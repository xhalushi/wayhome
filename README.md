# Wayhome

Local 3D wheelchair navigation simulator. The house has four rooms and eight parking spots. Select a half, side, and object, then confirm the trip. Within a room the chair drives directly to the selected spot. Between rooms it uses the connecting doorways and the stretch of hallway between them. The input badge identifies the current input source.

## Present on Windows

Power on the headset and open **Present Wayhome.cmd**. The launcher starts or reuses the local reader, opens the presentation window, and begins alpha calibration. Follow the four open/closed cues. Navigation starts automatically. If the browser asks for audio interaction, select **Enable spoken cues**.

## Run locally

With Node.js 22.18 or newer installed, run these commands in this folder:

```powershell
npm.cmd install
npm.cmd run dev
```

Open the local URL Vite prints. For keyboard-only use, select **Stop headset**. Both choices remain visible. Tap Space for the first (blue) choice or hold Space for at least 0.65 seconds for the second (amber) choice. Release to select. You can also click a choice directly. Escape backs up one step before departure. Open Controls to adjust the hold time. The 3D and Plan buttons change the camera while preserving the chair's location.

## Test gaze selection with your Core-8

1. Power on the Core-8, enable Bluetooth on the PC, and close Core Recorder or other programs using the amplifier. Fit the headset according to its instructions and verify the physical positions for channels 6–8 are **PO7, POz and PO8**. The reader expects the standard eight-channel layout at 250 Hz.
2. Close the standalone g.Pype example, then double-click **Start Core-8.cmd**. This opens the example’s filtered EEG graph and sends the same acquisition to the simulator. Keep the graph open. When several amplifiers are nearby, run `& '.\Start Core-8.cmd' --serial YOUR_SERIAL`. Wait for **First EEG samples received**, then open http://127.0.0.1:8765/. The existing Vite preview also works. At http://127.0.0.1:8765/scores a rising `sequence` shows samples arriving, and `issues` identifies any rear channels that fail the decoder’s amplitude checks. On a fresh checkout, run `npm.cmd install` and `npm.cmd run build` to create the browser files before starting the reader.
3. Use a 60 Hz or faster display. Keep the wearer’s screen private, use an extended desktop for presentations, and keep screen mirroring off. **Flashing lights can trigger seizures.** Skip flicker with known photosensitivity or visually triggered seizures. Press **Esc** or **Stop headset** to stop immediately if uncomfortable. Keyboard navigation works with flicker off.
4. Select **Stop headset**, then **Headset → Flashing gaze targets** and choose either **Compare** (5 and 7.5 Hz, then 6 and 8.5 Hz) or **Use only the slowest pair**. Choose **Full cap** to screen all eight inputs and keep the ones that pass the initial amplitude checks, or **Rear three** to compare with PO7, POz and PO8. The displayed channels stay fixed through calibration, validation and navigation. Press **Start calibration**. The two large markers sit on opposite sides of the choice area with a steady center cross. Keep your gaze on the indicated left, right or center target until the instruction changes.
5. For each pair the reader uses three separate two-second windows per cue to estimate the target and rest responses. It selects the pair with the clearest separation for both targets and learns a threshold for each. A fresh set of three validation cues tests these settings. If a choice is missed or rest triggers a selection, repeat calibration or use Space. The settings apply to the current headset session.
6. Select **Use gaze for navigation**. Rest on the cross until the status invites a choice, then look at either marker. Rest between decisions. Space tap/hold and mouse clicks work in navigation. The markers disappear during travel. Esc stops headset mode.

### Eyes-closed alpha switch

Close the standalone alpha example or Recorder, then launch **Start Core-8.cmd**. Open the local simulator and enable audio. Alpha calibration starts automatically. Follow four roughly six-second cues: open, closed, open, closed. A high tone means open during calibration, and a low tone means closed. The reader checks each usable channel for a repeatable rise in 8–13 Hz power and uses the channel with the clearest separation for that session.

Open your eyes after calibration to arm the first choice. The outlined option is offered for about six seconds. Keep your eyes open to let it pass, or close and hold them after the option is armed to select it. Reopen after each choice. The final Go there / Choose again step still confirms the route. At arrival, open your eyes to arm a new trip, then hold them closed continuously for four seconds. Signal interruptions pause selection and require fresh open-eye input before choices resume. Space and clicks work for ordinary choices, and Esc deliberately exits headset mode.

### Reader setup on another Windows PC

Use 64-bit Windows CPython 3.12. From this folder:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r headset/requirements.txt
.\.venv\Scripts\python.exe headset/test_core8.py
```

If the reader cannot find the amplifier, try g.tec’s Core-8 live scope in its own session to verify contact, then close it before restarting the reader. The Core-8 communicates over Bluetooth Low Energy. Its USB cable is for charging. If the webpage reports a connection error, verify the reader printed its ready message and use the simulator’s local HTTP address. The reader listens on port 8765 on loopback and only sends scores and stream status. It keeps a rolling two-second sample buffer in memory.

The decoder uses canonical correlation analysis on the selected channels, comparing band-limited EEG against sine and cosine references at the two displayed frequencies and their second harmonics. These are correlation scores, not probabilities. A decision needs both a minimum score and a lead over the other marker, sustained across several fresh updates. The browser drives the two markers from display frame timestamps. Measured frame cadence is a software check and cannot verify the light output of a particular monitor.

[g.tec Core-8 setup and live scope](https://gpype.gtec.at/content/2_gpype_training/season3_gearing_up/s3e1_bci_core8.html) · [g.Pype educational use and licensing](https://gpype.gtec.at/content/5_faq/index.html) · [Epilepsy Foundation photosensitivity guidance](https://www.epilepsy.com/what-is-epilepsy/seizure-triggers/photosensitivity)

## Other switch adapters

A separate press-and-release adapter running in the page can call:

```ts
window.wayhomeInput.update('emotiv', true)  // Recognized intentional activation
window.wayhomeInput.update('emotiv', false) // Wearer returned to neutral
window.wayhomeInput.disconnect('emotiv')    // Release the source on disconnect
```

Use `'unicorn'` for the Core adapter. A short activation selects blue and a sustained activation selects amber when the wearer returns to neutral. Disconnect cancels a pending choice. Discard stale samples and wait for a fresh neutral state after connecting or recovering from signal loss. For Insight, a local connector can hold the Cortex credentials, load the wearer's trained profile and convert command detections into these edges. For Core, a local classifier can produce the same edges from the EEG stream. Calibration, quality checks and the device connection belong in that adapter. This release simulates motion entirely on screen.

## Verify

```powershell
npm.cmd test
npm.cmd run build
```

Tests cover all 56 distinct trips, all eight same-location cases, correction and confirmation, and held-input behavior.
