# Voice

Speech is optional. No weights or sample voices ship with the project.
Check the licence for each model and use reference audio only with permission.
Keep clips and transcripts private in `agent/voices/`. See the web README for setup.

## Playback
- **A spoken version of each reply**, written by a local model (chosen for
  good prose, many languages, and speed): no markdown, code or tables;
  numbers, dates, times and units written out as words. OmniVoice misreads
  digits (247 as "2847", "October 15th" as "50th"). It also says which
  language the reply is in, and that picks the model and the voice, once per
  reply, so the voice never changes halfway through. Changed while building
  it: the model keeps the numbers in digits and code writes them as words
  (see the spoken version below), as it got numbers wrong.
- **Speech starts on the first sentence** while the model is still writing.
- **A play button on every reply**, a reply still being written included:
  it reads what is there and keeps up. It reads everything, however long.
  Stop, pause and speed. Dictating stops playback; typing does not.
- **The audio is kept** for replay offline. Offline, the play button is
  disabled when nothing is kept.
- **Only chat replies** for now: not reminders, check-ins or guard questions.
- **Web and Android.** On Android playback goes on with the screen locked or
  the app in the background, through a media session (headset buttons,
  Bluetooth).

### Spoken version

- The server follows each assistant message as it streams and cuts it at
  the end of each markdown block. Each block goes to the writer model with
  the spoken text so far, and comes back as sentences to read.
- Code, tables and widget cards become one short spoken line saying what is
  on screen, or nothing.
- The first block also gives the language.
- **Numbers**: asked to write them as words, the writer model said 15 as
  fourteen in two of three dates, "quinze" once, dropped digits of a flight
  number and an order number, and wrote "doisprezece notificări". The
  chat's model got all of them right, but its server answers one request at
  a time (a short one waited 14.7 s behind a reply), so a reply could not be
  read while written. Asked to keep numbers as written, the writer model
  copied all of them in 16 of 16 parts. So it keeps digits,
  code checks that every number it writes is one of the block's and that
  none of the prose's is dropped (otherwise the block is read as plain
  text), and `numbers.ts` writes them out in Romanian and English.
- The writer model's output is read as it streams, the first clause of a
  reply on its own: waiting for its whole first paragraph, and for OmniVoice
  to make a whole long first sentence, put 4–6 s between the paragraph and
  its sound.
- In a voice conversation the agent is told to answer for the ear, so the
  spoken version has little to change.

### Speech

- One audio URL per reply, with the chat id and the message id in it. While
  the reply is being read it is a growing Ogg Opus stream, from the TTS
  output through ffmpeg. Once done, the same URL serves the kept file, with
  ranges. An `<audio>` element and ExoPlayer both play it as it is, and both
  give a media session (lock screen, headset buttons).
- Audio is made only for replies that are played (and every reply in a
  voice conversation). Once started, a reply is made to the end even if
  playback stops, so a replay is instant.
- The audio and its spoken text are kept with the chat's media, and go when
  the chat is deleted.

### Web

- A play button on each reply; stop, pause, speed. Dictating stops it.
- The service worker keeps the audio of a reply once it is played, so it
  replays offline.

### Android

- The same button, and playback in a Media3 `MediaSessionService`, which
  keeps going with the screen locked or the app in the background.
- The audio is kept with the chat's offline copy, and trimmed with it.
