import io
import json
import socket
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import run


class LauncherTests(unittest.TestCase):
    def response(self, payload, status=200):
        response = Mock()
        response.status = status
        response.read.return_value = json.dumps(payload).encode('utf-8')
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        return response

    def check_health(self, payload, status=200):
        opener = Mock()
        opener.open.return_value = self.response(payload, status)
        with patch.object(run.urllib.request, 'build_opener', return_value=opener):
            return run.is_documorph_running(8000)

    def test_health_requires_application_identity(self):
        self.assertFalse(self.check_health({'status': 'ok'}))
        self.assertFalse(self.check_health({'status': 'ok', 'app': 'Another app'}))
        self.assertFalse(self.check_health(['ok']))
        self.assertFalse(self.check_health({'status': 'ok', 'app': 'DocuMorph Pro'}, 503))
        self.assertTrue(self.check_health({'status': 'ok', 'app': 'DocuMorph Pro'}))

    def test_malformed_health_is_not_an_instance(self):
        response = self.response(None)
        response.read.return_value = b'not JSON'
        opener = Mock()
        opener.open.return_value = response
        with patch.object(run.urllib.request, 'build_opener', return_value=opener):
            self.assertFalse(run.is_documorph_running())

    def test_occupied_port_is_not_free(self):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
            listener.bind(('127.0.0.1', 0))
            listener.listen(1)
            self.assertFalse(run.is_port_free(listener.getsockname()[1]))

    def test_no_free_ports_fails_explicitly(self):
        with patch.object(run, 'is_port_free', return_value=False):
            with self.assertRaisesRegex(RuntimeError, 'puerto local'):
                run.find_available_port(8001, 2)

    def test_wait_detects_dead_server(self):
        server = SimpleNamespace(started=False)
        thread = Mock()
        thread.is_alive.return_value = False
        with patch.object(run, 'is_documorph_running') as check:
            self.assertFalse(run.wait_for_server(8000, server, thread))
            check.assert_not_called()

    def test_wait_requires_completed_startup_and_identity(self):
        server = SimpleNamespace(started=True)
        thread = Mock()
        thread.is_alive.return_value = True
        with patch.object(run, 'is_documorph_running', return_value=True):
            self.assertTrue(run.wait_for_server(8000, server, thread))
        server.started = False
        with patch.object(run, 'is_documorph_running') as check:
            self.assertFalse(run.wait_for_server(8000, server, thread, timeout=0.001))
            check.assert_not_called()

    def test_failed_start_does_not_open_ui_and_stops_server(self):
        server, thread = SimpleNamespace(should_exit=False), Mock()
        with patch.object(run.sys, 'argv', ['run.py']), \
             patch.object(run, 'is_port_free', return_value=True), \
             patch.object(run, 'start_server_thread', return_value=(server, thread)), \
             patch.object(run, 'wait_for_server', return_value=False), \
             patch.object(run, 'open_native_window') as native, \
             patch.object(run, 'open_browser') as browser, \
             patch.object(run, 'show_startup_error') as error:
            self.assertEqual(run.main(), 1)
        native.assert_not_called()
        browser.assert_not_called()
        error.assert_called_once()
        self.assertTrue(server.should_exit)
        thread.join.assert_called_once()

    def test_native_close_stops_owned_server(self):
        server, thread = SimpleNamespace(should_exit=False), Mock()
        with patch.object(run.sys, 'argv', ['run.py']), \
             patch.object(run, 'is_port_free', return_value=True), \
             patch.object(run, 'start_server_thread', return_value=(server, thread)), \
             patch.object(run, 'wait_for_server', return_value=True), \
             patch.object(run, 'open_native_window'), \
             patch.object(run, 'open_browser') as browser:
            self.assertEqual(run.main(), 0)
        browser.assert_not_called()
        self.assertTrue(server.should_exit)
        thread.join.assert_called_once()

    def test_native_error_falls_back_and_interrupt_stops_server(self):
        server, thread = SimpleNamespace(should_exit=False), Mock()
        with patch.object(run.sys, 'argv', ['run.py']), \
             patch.object(run, 'is_port_free', return_value=True), \
             patch.object(run, 'start_server_thread', return_value=(server, thread)), \
             patch.object(run, 'wait_for_server', return_value=True), \
             patch.object(run, 'open_native_window', side_effect=RuntimeError('native failed')), \
             patch.object(run, 'open_browser') as browser, \
             patch.object(run, 'wait_for_browser_server', side_effect=KeyboardInterrupt):
            self.assertEqual(run.main(), 0)
        browser.assert_called_once_with('http://127.0.0.1:8000')
        self.assertTrue(server.should_exit)
        thread.join.assert_called_once()

    def test_browser_reuses_existing_instance(self):
        with patch.object(run.sys, 'argv', ['run.py', '--browser']), \
             patch.object(run, 'is_port_free', return_value=False), \
             patch.object(run, 'is_documorph_running', return_value=True), \
             patch.object(run, 'start_server_thread') as start, \
             patch.object(run, 'open_native_window') as native, \
             patch.object(run, 'open_browser') as browser:
            self.assertEqual(run.main(), 0)
        start.assert_not_called()
        native.assert_not_called()
        browser.assert_called_once_with('http://127.0.0.1:8000')

    def test_native_window_enables_downloads(self):
        webview = SimpleNamespace(settings={'ALLOW_DOWNLOADS': False},
                                  create_window=Mock(), start=Mock())
        with patch.dict(run.sys.modules, {'webview': webview}):
            run.open_native_window('http://127.0.0.1:8000')
        self.assertTrue(webview.settings['ALLOW_DOWNLOADS'])
        webview.create_window.assert_called_once()
        webview.start.assert_called_once()

    def test_null_writer_discards_output(self):
        writer = run.NullWriter()
        self.assertEqual(writer.write('message'), 7)
        self.assertFalse(writer.isatty())
        self.assertEqual(writer.getvalue(), '')


if __name__ == '__main__':
    unittest.main()
