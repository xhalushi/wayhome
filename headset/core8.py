"""Local Core-8 reader for eyes-closed alpha and visually evoked responses."""
import argparse
import json
import os
import re
import subprocess
import webbrowser
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock, Thread
from time import monotonic
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen

import numpy as np
from scipy.signal import butter, sosfiltfilt


RATE = 250
WINDOW_SECONDS = 2
SAMPLES = RATE * WINDOW_SECONDS
FREQUENCIES = (12, 15)
PAIRS = {'slow': (5, 7.5), 'moderate': (6, 8.5), 'legacy': FREQUENCIES}
PORT = 8765
DIST = Path(__file__).resolve().parents[1] / 'dist'
CHANNELS = ('Fz', 'C3', 'Cz', 'C4', 'Pz', 'PO7', 'POz', 'PO8')
POSTERIOR = CHANNELS[5:]


def reference_basis(hz):
    phase = 2 * np.pi * hz * np.arange(SAMPLES) / RATE
    terms = [fn(h * phase) for h in (1, 2) for fn in (np.sin, np.cos)]
    return np.linalg.qr(np.column_stack(terms))[0]


REFERENCES = {hz: reference_basis(hz) for pair in PAIRS.values() for hz in pair}
PASSBAND = butter(3, [3, 36], fs=RATE, btype='bandpass', output='sos')


def contact_issues(eeg, labels=POSTERIOR):
    # Broad amplitude checks in microvolts. This does not measure impedance.
    issues = []
    for label, channel in zip(labels, eeg.T):
        if not np.isfinite(channel).all():
            issues.append(f'{label}: invalid samples')
        elif np.ptp(channel) < 1:
            issues.append(f'{label}: flat signal')
        elif np.ptp(channel) > 350:
            issues.append(f'{label}: large swings')
    return issues


def classify_window(eeg, frequencies=FREQUENCIES, labels=POSTERIOR):
    """CCA via orthonormal bases. The maximum singular value is the correlation."""
    if not labels or eeg.shape != (SAMPLES, len(labels)) or contact_issues(eeg, labels):
        return None
    filtered = sosfiltfilt(PASSBAND, eeg, axis=0)
    centered = filtered - filtered.mean(axis=0)
    basis, singular, _ = np.linalg.svd(centered, full_matrices=False)
    basis = basis[:, singular > singular[0] * 1e-6]
    return [float(np.linalg.svd(basis.T @ REFERENCES[hz], compute_uv=False)[0]) for hz in frequencies]


class SampleBuffer:
    def __init__(self):
        self.rows = deque(maxlen=SAMPLES)
        self.lock = Lock()
        self.last = 0.0
        self.sequence = 0

    def push(self, frame):
        # Core-8 default montage: Fz C3 Cz C4 Pz PO7 POz PO8.
        rows = np.asarray(frame)[:, :8].copy()
        now = monotonic()
        with self.lock:
            if now - self.last > .35:
                self.rows.clear()
            self.rows.extend(rows)
            self.last = now
            self.sequence += len(rows)

    def latest(self):
        with self.lock:
            sequence = self.sequence
            fresh = monotonic() - self.last < .35
            eeg = np.asarray(self.rows) if fresh and len(self.rows) == SAMPLES else None
        return sequence, fresh, eeg

    def alpha(self):
        sequence, fresh, eeg = self.latest()
        powers = {}
        issues = []
        if eeg is not None:
            # One-second Hann spectrum, matching the open/closed display.
            window = eeg[-RATE:]
            taper = np.hanning(RATE)
            for label, values in zip(CHANNELS, window.T):
                issue = contact_issues(values[:, None], [label])
                if issue:
                    issues.extend(issue)
                    continue
                spectrum = np.abs(np.fft.rfft((values - values.mean()) * taper)) * (2 / taper.sum())
                powers[label] = float(10 * np.log10(max(np.sum(spectrum[8:14] ** 2), 1e-12)))
        state = 'ready' if powers else 'offline' if not fresh else 'warming' if eeg is None else 'contact'
        return dict(state=state, sequence=sequence, powers=powers, issues=issues)

    def snapshot(self, frequencies=FREQUENCIES, channels='rear'):
        sequence, fresh, eeg = self.latest()
        labels = POSTERIOR if channels == 'rear' else CHANNELS if channels == 'auto' else channels.split(',')
        issues = []
        scores = None
        if eeg is not None:
            issues = contact_issues(eeg[:, [CHANNELS.index(label) for label in labels]], labels)
            if channels == 'auto':
                excluded = {issue.split(':')[0] for issue in issues}
                labels = [label for label in labels if label not in excluded]
            if labels:
                scores = classify_window(eeg[:, [CHANNELS.index(label) for label in labels]], frequencies, labels)
        state = 'offline' if not fresh else 'warming' if eeg is None else 'contact' if scores is None else 'ready'
        return dict(state=state, sequence=sequence, scores=scores,
                    issues=issues, channels=labels,
                    frequencies=frequencies, windowMs=1000 * WINDOW_SECONDS)


def handler_for(buffer):
    # Only publish the built simulator and its bundled assets.
    assets = {'/': (DIST / 'index.html', 'text/html; charset=utf-8')}
    for asset in (DIST / 'assets').glob('*'):
        if asset.suffix in ('.css', '.js'):
            mime = 'text/css' if asset.suffix == '.css' else 'text/javascript'
            assets['/assets/' + asset.name] = (asset, mime)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            origin = self.headers.get('Origin', '')
            if origin and not re.fullmatch(r'http://(?:localhost|127\.0\.0\.1)(?::\d+)?', origin):
                self.send_error(403)
                return
            url = urlsplit(self.path)
            path = url.path
            if path == '/alpha':
                payload = json.dumps(buffer.alpha(), allow_nan=False).encode()
                mime = 'application/json'
            elif path == '/scores':
                query = parse_qs(url.query, keep_blank_values=True)
                pair = query.get('pair', ['legacy'])[0]
                if pair not in PAIRS:
                    self.send_error(400, 'Unknown frequency pair')
                    return
                channels = query.get('channels', ['rear'])[0]
                labels = channels.split(',')
                if channels not in ('auto', 'rear') and (not set(labels) <= set(CHANNELS) or len(set(labels)) != len(labels)):
                    self.send_error(400, 'Unknown or duplicate EEG channel')
                    return
                payload = json.dumps(buffer.snapshot(PAIRS[pair], channels), allow_nan=False).encode()
                mime = 'application/json'
            elif path in assets:
                filename, mime = assets[path]
                if not filename.is_file():
                    self.send_error(503, 'Build the simulator with npm run build, then restart the reader.')
                    return
                payload = filename.read_bytes()
            else:
                self.send_error(404)
                return
            self.send_response(200)
            if origin:
                self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *args):
            pass
    return Handler


def attach_reader(pipeline, source, buffer):
    import gpype as gp

    class EEGSink(gp.Sink):
        def setup(self, data, port_context_in):
            context = port_context_in['in']
            if context.get('sampling_rate') != RATE or context.get('channel_count', 0) < 8:
                raise ValueError(f'Gaze decoding requires eight EEG channels at {RATE} Hz; check amplifier settings.')
            return super().setup(data, port_context_in)

        def step(self, data):
            first = buffer.sequence == 0
            buffer.push(data['in'])
            if first and buffer.sequence:
                print('First EEG samples received. Check live status at http://127.0.0.1:8765/scores', flush=True)

    pipeline.connect(source, EEGSink())


def attach_scope(app, pipeline, source):
    """Return the filtered signal displayed by g.tec's example."""
    import gpype as gp
    scope = gp.TimeSeriesScope(amplitude_limit=50, time_window=10)
    filtered = gp.Bandstop(f_lo=58, f_hi=62)
    nodes = [source, gp.Bandpass(f_lo=1, f_hi=30), gp.Bandstop(f_lo=48, f_hi=52),
             filtered, scope]
    for before, after in zip(nodes, nodes[1:]):
        pipeline.connect(before, after)
    app.add_widget(scope)
    return filtered


def open_presentation():
    url = f'http://127.0.0.1:{PORT}/'
    for variable in ('ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'):
        root = os.environ.get(variable)
        if not root:
            continue
        edge = Path(root) / 'Microsoft/Edge/Application/msedge.exe'
        if edge.is_file():
            profile = Path(os.environ['LOCALAPPDATA']) / 'Wayhome/Presentation'
            subprocess.Popen([str(edge), f'--app={url}', '--start-maximized', '--no-first-run',
                              f'--user-data-dir={profile}', '--autoplay-policy=no-user-gesture-required'])
            return
    webbrowser.open(url)


def run_session(app, pipeline, source, server, buffer, present=False):
    filtered = attach_scope(app, pipeline, source)
    attach_reader(pipeline, filtered, buffer)
    pipeline.start()
    worker = Thread(target=server.serve_forever, daemon=True)
    worker.start()
    try:
        if present:
            from PySide6.QtCore import QTimer
            QTimer.singleShot(500, open_presentation)
        print(f'Keep the EEG graph open. Simulator: http://127.0.0.1:{server.server_port}/', flush=True)
        app.run()
    finally:
        server.shutdown()
        worker.join()
        pipeline.stop()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--serial', help='Select this amplifier when several are in range')
    parser.add_argument('--present', action='store_true', help='Open the presentation, reusing a running reader')
    args = parser.parse_args()
    if args.present:
        try:
            with urlopen(f'http://127.0.0.1:{PORT}/alpha', timeout=1) as response:
                packet = json.load(response)
            if isinstance(packet, dict) and {'state', 'powers', 'sequence'} <= packet.keys():
                open_presentation()
                return
        except (OSError, ValueError):
            pass
    import gpype as gp
    app = gp.MainApp()
    buffer = SampleBuffer()
    with ThreadingHTTPServer(('127.0.0.1', PORT), handler_for(buffer)) as server:
        with gp.Pipeline() as pipeline:
            source = gp.BCICore(serial=args.serial, montage=None)
            print('Looking for the Core-8 over Bluetooth. Waiting for the first EEG samples...', flush=True)
            run_session(app, pipeline, source, server, buffer, args.present)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
