"""Shared XVEI UFW protocol. Keep in sync with lib/ufw-engine.py in XVEI."""
import fcntl
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tempfile

POLICY = Path('/etc/xvei-ufw-policy.json')
MARK = 'xvei-managed-v1'


def run(*args, optional=False):
    p = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                       universal_newlines=True, env=dict(os.environ, LC_ALL='C'))
    if p.returncode and not optional:
        raise ValueError(p.stderr.strip() or p.stdout.strip() or args[0] + ' failed')
    return p.stdout if p.returncode == 0 else ''


def endpoint(value):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9]{1,5}/(?:tcp|udp)', value):
        raise ValueError('Expected PORT/tcp or PORT/udp')
    port, proto = value.split('/')
    if not 1 <= int(port) <= 65535:
        raise ValueError('Invalid port')
    return str(int(port)) + '/' + proto


def rule(action, target, source='any'):
    port, proto = endpoint(target).split('/')
    if action not in ('allow', 'deny'):
        raise ValueError('Invalid rule action')
    if source != 'any':
        source = str(ipaddress.ip_network(source, strict=False)) if '/' in source else str(ipaddress.ip_address(source))
    return [action, 'proto', proto, 'from', source, 'to', 'any', 'port', port]


def ssh_info(connection):
    parts = connection.split()
    peer = parts[0] if len(parts) == 4 else ''
    current = parts[3] if len(parts) == 4 else ''
    ports = {current} if current.isdecimal() else set()
    binary = shutil.which('sshd') or '/usr/sbin/sshd'
    if os.path.exists(binary):
        ports.update(re.findall(r'^port ([0-9]+)$', run(binary, '-T', optional=True), re.M))
    if shutil.which('ss'):
        for line in run('ss', '-ltnpH', optional=True).splitlines():
            fields = line.split()
            if len(fields) > 4 and ('"sshd"' in line or '"sshd-session"' in line):
                ports.add(fields[3].rsplit(':', 1)[-1])
    return sorted(int(p) for p in ports if p.isdecimal() and 1 <= int(p) <= 65535), peer, int(current) if current.isdecimal() else 0


def snapshot(connection):
    available = bool(shutil.which('ufw'))
    status = run('ufw', 'status', 'numbered') if available else ''
    added = run('ufw', 'show', 'added') if available else ''
    excluded = json.loads(POLICY.read_text()) if POLICY.exists() else []
    if not isinstance(excluded, list):
        raise ValueError('Invalid XVEI UFW policy')
    excluded = sorted(set(map(endpoint, excluded)))
    ports, peer, current = ssh_info(connection)
    rules = []
    for line in added.splitlines():
        if not line.startswith('ufw '):
            continue
        args = shlex.split(line)[1:]
        managed = args[-2:] == ['comment', MARK]
        rules.append(dict(text=line, managed=managed))
    return dict(available=available, active=status.startswith('Status: active'), status=status,
                rules=rules, excluded=excluded, ssh=ports, peer=peer, current=current,
                revision=hashlib.sha256(json.dumps([status, added, excluded, ports, peer, current]).encode()).hexdigest())


def unpack(args):
    # UFW may render a rule entered in full syntax in its shorter equivalent.
    if args[-2:] == ['comment', MARK]:
        args = args[:-2]
    if len(args) == 2 and '/' in args[1]:
        return rule(args[0], args[1])
    if len(args) == 9 and args[1:2] == ['proto'] and args[3:4] == ['from'] and args[5:8] == ['to', 'any', 'port']:
        return rule(args[0], args[8] + '/' + args[2], args[4])
    # The canonical output can place the protocol last.
    if len(args) == 9 and args[1:2] == ['from'] and args[3:6] == ['to', 'any', 'port'] and args[7:8] == ['proto']:
        return rule(args[0], args[6] + '/' + args[8], args[2])
    raise ValueError('Complex rule')


def simple(text):
    try:
        args = shlex.split(text)[1:]
        if len(args) > 2 and args[-2] == 'comment':
            args = args[:-2]
        return unpack(args)
    except ValueError:
        return None


def matches_source(source, peer):
    return source == 'any' or ipaddress.ip_address(peer) in ipaddress.ip_network(source, strict=False)


def plan(state, changes, agent=False):
    if agent and state['current'] not in state['ssh']:
        raise ValueError('Cannot identify the active SSH port. Reconnect and retry.')
    if not isinstance(changes, list) or len(changes) > 500:
        raise ValueError('Invalid change list')
    excluded = set(state['excluded'])
    existing = {r['text']: r for r in state['rules']}
    rules = [simple(r['text']) for r in state['rules']]
    operations = []
    for change in changes:
        op = change['op']
        if op in ('exclude', 'include'):
            target = endpoint(change['target'])
            if agent and int(target.split('/')[0]) in state['ssh']:
                raise ValueError('Agent cannot change SSH ports')
            (excluded.add if op == 'exclude' else excluded.discard)(target)
            operations.append(dict(before='Предлагать открытие ' + target if op == 'exclude' else 'Не предлагать ' + target,
                                   after='Не предлагать ' + target if op == 'exclude' else 'Предлагать открытие ' + target,
                                   command=None, ssh=False, change=change))
            continue
        if not state['available'] or not state['active']:
            raise ValueError('UFW is not active')
        if op == 'add':
            target = endpoint(change['target'])
            args = rule(change['action'], target, change.get('source') or 'any')
            if args in rules:
                raise ValueError('This rule already exists')
            # Keep existing rules in their original order.
            command = args + ['comment', MARK]
            before, after = '—', shlex.join(command) if hasattr(shlex, 'join') else ' '.join(command)
            rules.append(args)
        elif op == 'remove':
            before = change['text']
            if not existing.pop(before, {}).get('managed'):
                raise ValueError('Only XVEI rules can be removed')
            args = simple(before)
            if not args:
                raise ValueError('Complex rules must be managed in the terminal')
            target = args[-1] + '/' + args[2]
            command = ['--force', 'delete'] + shlex.split(before)[1:]
            after = '—'
        else:
            raise ValueError('Invalid change')
        port, proto = target.split('/')
        if agent and int(port) in state['ssh']:
            raise ValueError('Agent cannot change SSH ports')
        if proto == 'tcp' and not state['ssh'] and not (op == 'add' and args[0] == 'allow'):
            raise ValueError('Cannot identify the SSH port')
        ssh = proto == 'tcp' and int(port) in state['ssh']
        if ssh and op == 'add' and args[0] != 'allow':
            raise ValueError('Use a restricted SSH allow rule instead of adding a deny')
        if ssh and op == 'remove' and args[0] == 'allow':
            peer = state['peer']
            # Only trust a restricted rule already installed for the current client.
            # Unknown or earlier matching deny rules prevent certifying the replacement.
            if not peer or int(port) != state['current'] or not any(
                candidate and candidate[0] == 'allow' and candidate[2] == 'tcp'
                and candidate[-1] == port and candidate[4] != 'any'
                and matches_source(candidate[4], peer)
                and text != before and not any(c.get('text') == text for c in changes)
                and all(previous and (previous[0] == 'allow' or previous[2] != 'tcp'
                        or previous[-1] != port or not matches_source(previous[4], peer))
                        for previous in [simple(r['text']) for r in state['rules'][:index]])
                for index, text in enumerate(r['text'] for r in state['rules'])
                for candidate in [simple(text)]
            ):
                raise ValueError('First add a restricted SSH allow rule for the current client and verify a new SSH connection')
        operations.append(dict(before=before, after=after, command=command, ssh=ssh, change=change))
    return operations, sorted(excluded)


def save_policy(excluded):
    with tempfile.NamedTemporaryFile(mode='w', dir=str(POLICY.parent), delete=False) as handle:
        temp = handle.name
        try:
            json.dump(excluded, handle)
            handle.flush()
            os.fsync(handle.fileno())
            os.replace(temp, str(POLICY))
        finally:
            if os.path.exists(temp):
                os.unlink(temp)


def suggestions(state, candidates):
    listeners = {}
    if shutil.which('ss'):
        for line in run('ss', '-H', '-lntu', optional=True).splitlines():
            fields = line.split()
            if len(fields) < 6 or fields[0] not in ('tcp', 'udp'):
                continue
            address, _, port = fields[4].rpartition(':')
            try:
                ip = ipaddress.ip_address(address.strip('[]').split('%')[0])
                local = (getattr(ip, 'ipv4_mapped', None) or ip).is_loopback
            except ValueError:
                local = False
            key = port + '/' + fields[0]
            listeners[key] = listeners.get(key, False) or not local
    result = []
    for target in dict.fromkeys(map(endpoint, candidates)):
        if target in state['excluded'] or listeners.get(target) is False:
            continue
        port, proto = target.split('/')
        # A manual port-specific decision takes priority over an automatic suggestion.
        covered = False
        for line in state['status'].splitlines():
            match = re.match(r'^\[\s*\d+\]\s+([0-9,:]+)(?:/(tcp|udp))?(?:\s|$).*\b(?:ALLOW|DENY|REJECT|LIMIT) IN\b', line)
            if not match or match[2] not in (None, proto):
                continue
            for item in match[1].split(','):
                bounds = item.split(':')
                if all(n.isdecimal() for n in bounds) and int(bounds[0]) <= int(port) <= int(bounds[-1]):
                    covered = True
        if not covered:
            result.append(target)
    return result


def edit(state, candidates, connection, auto=False, approved=False):
    proposed = suggestions(state, candidates) if state['active'] else []
    changes = []
    if not auto:
        for index, item in enumerate(state['rules'], 1):
            print('{}: {} {}'.format(index, item['text'], '[XVEI]' if item['managed'] else '[manual]'))
        print('SSH: {}'.format(', '.join(map(str, state['ssh'])) or 'unknown'))
        print('Do not suggest: {}'.format(', '.join(state['excluded']) or 'none'))
        print('Suggested ports: {}'.format(', '.join(proposed) or 'none'))
        print('Enter allow/deny PORT/proto [IP/CIDR], exclude/include PORT/proto, or remove NUMBER.')
        while True:
            parts = input('Rule (Enter for preview): ').split()
            if not parts:
                break
            action = parts[0]
            if action in ('allow', 'deny') and len(parts) in (2, 3):
                changes.append(dict(op='add', action=action, target=parts[1], source=parts[2] if len(parts) == 3 else 'any'))
            elif action in ('exclude', 'include') and len(parts) == 2:
                changes.append(dict(op=action, target=parts[1]))
            elif action == 'remove' and len(parts) == 2 and parts[1].isdigit() and 1 <= int(parts[1]) <= len(state['rules']):
                changes.append(dict(op='remove', text=state['rules'][int(parts[1]) - 1]['text']))
            else:
                print('Invalid action.')
    else:
        changes = [dict(op='add', action='allow', target=target) for target in proposed]
    operations, _ = plan(state, changes)
    if not operations:
        return
    if approved and any(op['ssh'] for op in operations):
        raise ValueError('SSH port changes require a separate confirmation in the firewall editor')
    print('Before → after:')
    selected = []
    for op in operations:
        if approved or input('{} → {}. Apply? [y/N] '.format(op['before'], op['after'])).lower() == 'y':
            selected.append(op['change'])
    operations, excluded = plan(state, selected)
    if any(op['ssh'] for op in operations) and input(
        'Confirm SSH changes. Before removing access, verify a new SSH connection. Type SSH: '
    ) != 'SSH':
        return
    with open('/run/xvei-ufw.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if snapshot(connection)['revision'] != state['revision']:
            raise ValueError('Firewall state changed. Review the plan again.')
        apply_operations(state, operations, excluded)


def apply_operations(state, operations, excluded):
    for op in operations:
        if op['command']:
            run('ufw', *op['command'])
    if excluded != state['excluded']:
        save_policy(excluded)


def main():
    mode = sys.argv[1]
    connection = sys.argv[2] if len(sys.argv) > 2 else os.environ.get('SSH_CONNECTION', '')
    request = json.load(sys.stdin) if mode in ('preview', 'apply') else {}
    if mode in ('edit', 'open', 'open-approved'):
        edit(snapshot(connection), sys.argv[3:], connection, auto=mode != 'edit', approved=mode == 'open-approved')
        return
    with open('/run/xvei-ufw.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = snapshot(connection)
        if mode == 'status':
            print(json.dumps(state))
        elif mode == 'suggest':
            print('\n'.join(suggestions(state, sys.argv[3:])))
        elif mode in ('preview', 'apply'):
            if request['revision'] != state['revision']:
                raise ValueError('Firewall state changed. Refresh and review the plan again.')
            ops, excluded = plan(state, request['changes'], agent=request.get('agent'))
            if mode == 'preview':
                print(json.dumps([{k: v for k, v in op.items() if k != 'command'} for op in ops]))
                return
            if any(op['ssh'] for op in ops) and request.get('confirmSSH') is not True:
                raise ValueError('Explicit SSH confirmation is required')
            apply_operations(state, ops, excluded)
            print(json.dumps(snapshot(connection)))
        else:
            raise ValueError('Invalid operation')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, EOFError) as exc:
        sys.exit(str(exc))
