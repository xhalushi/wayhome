"""Live Core-8 alpha-power display for an eyes-open/eyes-closed comparison."""
import gpype as gp

from core8 import CHANNELS, RATE, attach_scope


def attach_alpha_display(app, pipeline, source):
    filtered = attach_scope(app, pipeline, source)
    eeg = gp.ChannelSelector(indices=list(range(len(CHANNELS))))
    labels = gp.ChannelLabeler(labels=list(CHANNELS))
    spectrum = gp.FFT(window_size=RATE, window_function='hann')
    alpha = gp.BandPower(bands=['alpha'])
    readout = gp.ResultScope(name='Alpha power · eyes open / eyes closed', history=8, decimals=1)
    nodes = [filtered, eeg, labels, spectrum, alpha, readout]
    for before, after in zip(nodes, nodes[1:]):
        pipeline.connect(before, after)
    app.add_widget(readout)
    return alpha


if __name__ == '__main__':
    app = gp.MainApp()
    with gp.Pipeline() as pipeline:
        source = gp.BCICore(montage=None)
        attach_alpha_display(app, pipeline, source)
        print('Opening Core-8. Compare 10 seconds eyes open and 10 seconds closed, three times.', flush=True)
        pipeline.start()
        try:
            app.run()
        finally:
            pipeline.stop()
