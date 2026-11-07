import unittest
import json
import os
from http.server import ThreadingHTTPServer
from urllib.request import urlopen
from time import monotonic, sleep
from unittest.mock import patch
import numpy as np
import gpype as gp
from core8 import RATE, SAMPLES, SampleBuffer, attach_reader, classify_window, handler_for, run_session


class CoreTests(unittest.TestCase):
    def test_alpha_uses_band_power_and_omits_unusable_electrodes(self):
        buffer = SampleBuffer()
        self.assertEqual(buffer.alpha()['state'], 'offline')
        phase = 2*np.pi*np.arange(SAMPLES)/RATE
        frame = np.tile((8*np.sin(10*phase))[:, None], (1,8))
        frame[:, 1] = 8*np.sin(20*phase)
        frame[:, 2] = 0
        buffer.push(frame)
        packet = buffer.alpha()
        self.assertEqual(packet['state'], 'ready')
        self.assertGreater(packet['powers']['Fz']-packet['powers']['C3'], 15)
        self.assertNotIn('Cz', packet['powers'])
        self.assertIn('Cz: flat signal', packet['issues'])

    def test_graph_and_http_share_one_acquisition(self):
        # Exercise the same GUI event loop, fan-out and local HTTP path as the launcher.
        from PySide6.QtCore import QTimer
        from PySide6.QtWidgets import QApplication
        with patch.dict(os.environ, {'QT_QPA_PLATFORM': 'offscreen'}):
            app = gp.MainApp()
        buffer = SampleBuffer()
        packets = []
        with ThreadingHTTPServer(('127.0.0.1', 0), handler_for(buffer)) as server, gp.Pipeline() as pipeline:
            source = gp.Generator(sampling_rate=RATE, channel_count=8, frame_size=4,
                                  signal_frequency=15, signal_amplitude=10, noise_amplitude=2)
            def sample():
                with urlopen(f'http://127.0.0.1:{server.server_port}/scores', timeout=1) as response:
                    packets.append(json.load(response))
                if len(packets) >= 2 and packets[-2]['state'] == 'ready':
                    QApplication.instance().quit()
            poll = QTimer()
            poll.timeout.connect(sample)
            poll.start(250)
            deadline = QTimer()
            deadline.setSingleShot(True)
            deadline.timeout.connect(QApplication.instance().quit)
            deadline.start(8000)
            try:
                run_session(app, pipeline, source, server, buffer)
            finally:
                poll.stop()
                deadline.stop()
        self.assertGreaterEqual(len(packets), 2)
        self.assertEqual(packets[-1]['state'], 'ready')
        self.assertGreater(packets[-1]['sequence'], packets[-2]['sequence'])
        self.assertGreater(packets[-1]['scores'][1], packets[-1]['scores'][0])

    def test_two_frequencies_rest_and_bad_contact(self):
        rng = np.random.default_rng(25)
        noise = rng.normal(0, 8, (SAMPLES, 3))
        self.assertLess(max(classify_window(noise)), .38)
        for pair in [(5, 7.5), (6, 8.5), (12, 15)]:
            for index, hz in enumerate(pair):
                response = 6 * np.sin(2*np.pi*hz*np.arange(SAMPLES)[:, None]/RATE + [0, .4, 1])
                scores = classify_window(noise + response, pair)
                self.assertGreater(scores[index], .38)
                self.assertGreater(scores[index]-scores[1-index], .09)
        self.assertIsNone(classify_window(noise * 0))

    def test_gap_discards_old_samples(self):
        buffer = SampleBuffer()
        with patch('core8.monotonic', return_value=10):
            buffer.push(np.random.default_rng(10).normal(size=(SAMPLES, 8)))
            self.assertEqual(buffer.snapshot()['state'], 'ready')
        with patch('core8.monotonic', return_value=11):
            self.assertEqual(buffer.snapshot()['state'], 'offline')
            buffer.push(np.ones((10,8)))
            self.assertEqual(buffer.snapshot()['state'], 'warming')

    def test_full_cap_uses_extra_channels_and_locks_selection(self):
        buffer = SampleBuffer()
        frame = np.random.default_rng(9).normal(0, 3, (SAMPLES, 8))
        frame[:, 0] += 12 * np.sin(2*np.pi*5*np.arange(SAMPLES)/RATE)
        frame[:, 5] = 0
        buffer.push(frame)
        packet = buffer.snapshot((5, 7.5), 'auto')
        self.assertEqual(packet['state'], 'ready')
        self.assertEqual(len(packet['channels']), 7)
        self.assertNotIn('PO7', packet['channels'])
        self.assertIn('PO7: flat signal', packet['issues'])
        self.assertGreater(packet['scores'][0] - packet['scores'][1], .3)
        self.assertEqual(buffer.snapshot()['state'], 'contact')
        locked = ','.join(packet['channels'])
        frame[:, 0] = 0
        buffer.push(frame)
        self.assertEqual(buffer.snapshot((5, 7.5), locked)['state'], 'contact')
        buffer.push(np.zeros_like(frame))
        self.assertEqual(buffer.snapshot((5, 7.5), 'auto')['state'], 'contact')

    def test_real_gpype_pipeline_with_generated_source(self):
        buffer = SampleBuffer()
        with gp.Pipeline() as pipeline:
            source = gp.Generator(sampling_rate=RATE, channel_count=8, frame_size=10,
                                  signal_frequency=12, signal_amplitude=10, noise_amplitude=2)
            attach_reader(pipeline, source, buffer)
            pipeline.start()
            try:
                until = monotonic() + 6
                while buffer.snapshot()['state'] != 'ready' and monotonic() < until:
                    sleep(.05)
                packet = buffer.snapshot()
                self.assertEqual(packet['state'], 'ready')
                self.assertGreater(packet['scores'][0], packet['scores'][1])
            finally:
                pipeline.stop()


if __name__ == '__main__':
    unittest.main()
