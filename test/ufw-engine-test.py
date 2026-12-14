import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('engine', Path(__file__).resolve().parents[1] / 'app/ufw-engine.py')
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)


class FirewallTests(unittest.TestCase):
    def test_suggestions_skip_local_excluded_and_existing_ports(self):
        state = {'excluded': ['80/tcp'], 'status': '[ 1] 53/udp DENY IN Anywhere'}
        sockets = 'tcp LISTEN 0 128 127.0.0.2:1080 0.0.0.0:*\ntcp LISTEN 0 128 0.0.0.0:443 0.0.0.0:*'
        with patch.object(engine.shutil, 'which', return_value='/usr/bin/ss'), patch.object(engine, 'run', return_value=sockets):
            self.assertEqual(engine.suggestions(state, ['80/tcp', '1080/tcp', '443/tcp', '53/udp']), ['443/tcp'])

    def test_agent_cannot_touch_ssh_even_with_an_existing_replacement(self):
        broad = 'ufw allow 2222/tcp comment xvei-managed-v1'
        narrow = 'ufw allow from 192.0.2.4 to any port 2222 proto tcp comment xvei-managed-v1'
        state = dict(available=True, active=True, excluded=[], ssh=[22, 2222], current=2222, peer='192.0.2.4',
                     rules=[dict(text=text, managed=True) for text in (broad, narrow)])
        safe = dict(op='add', action='allow', target='443/tcp')
        self.assertEqual(engine.plan(state, [safe], agent=True)[0][0]['command'][-3], '443')
        for change in (dict(op='remove', text=broad), dict(safe, target='02222/tcp', source='192.0.2.5'),
                       dict(safe, action='deny', target='2222/tcp'), dict(op='exclude', target='22/tcp'),
                       dict(op='include', target='2222/udp')):
            with self.assertRaisesRegex(ValueError, 'SSH'):
                engine.plan(state, [safe, change], agent=True)
        state['current'] = 0
        with self.assertRaisesRegex(ValueError, 'SSH'):
            engine.plan(state, [safe], agent=True)

    def test_manual_rules_and_ssh_access_are_protected(self):
        broad = 'ufw allow 2222/tcp comment xvei-managed-v1'
        narrow = 'ufw allow from 192.0.2.0/24 to any port 2222 proto tcp comment xvei-managed-v1'
        manual = 'ufw allow 443/tcp'
        state = dict(available=True, active=True, excluded=[], ssh=[2222], current=2222, peer='192.0.2.4',
                     rules=[dict(text=broad, managed=True), dict(text=manual, managed=False)])
        with self.assertRaisesRegex(ValueError, 'Only XVEI'):
            engine.plan(state, [dict(op='remove', text=manual)])
        with self.assertRaisesRegex(ValueError, 'restricted SSH'):
            engine.plan(state, [dict(op='remove', text=broad)])
        state['rules'].append(dict(text=narrow, managed=True))
        operations, _ = engine.plan(state, [dict(op='remove', text=broad)])
        self.assertTrue(operations[0]['ssh'])
        with self.assertRaisesRegex(ValueError, 'restricted SSH'):
            engine.plan(state, [dict(op='remove', text=broad), dict(op='remove', text=narrow)])


if __name__ == '__main__':
    unittest.main()
