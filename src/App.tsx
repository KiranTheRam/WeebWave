import {
  startTransition,
  useEffect,
  useRef,
  useState,
} from 'react'
import './App.css'
import { type DetectionHistoryEntry, type DetectionResponse } from './types'

const HISTORY_STORAGE_KEY = 'weebwave-history'
const MAX_HISTORY_ITEMS = 8
const RECORDING_DURATION_MS = 8_000
const RECORDING_DURATION_SECONDS = RECORDING_DURATION_MS / 1_000
const DEFAULT_WAV_SAMPLE_RATE = 44_100

function App() {
  const [status, setStatus] = useState<
    'idle' | 'recording' | 'analyzing' | 'success' | 'error'
  >('idle')
  const [result, setResult] = useState<DetectionResponse | null>(null)
  const [history, setHistory] = useState<DetectionHistoryEntry[]>([])
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [recordingCountdown, setRecordingCountdown] = useState(
    RECORDING_DURATION_SECONDS,
  )

  const statusRef = useRef(status)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const processorNodeRef = useRef<ScriptProcessorNode | null>(null)
  const gainNodeRef = useRef<GainNode | null>(null)
  const pcmChunksRef = useRef<Float32Array[]>([])
  const recordingTimeoutRef = useRef<number | null>(null)
  const recordingStartRef = useRef<number | null>(null)
  const countdownRef = useRef<number | null>(null)
  const isStoppingRef = useRef(false)

  useEffect(() => {
    const storedHistory = window.localStorage.getItem(HISTORY_STORAGE_KEY)

    if (!storedHistory) {
      return
    }

    try {
      const parsed = JSON.parse(storedHistory) as DetectionHistoryEntry[]
      setHistory(parsed)
    } catch {
      window.localStorage.removeItem(HISTORY_STORAGE_KEY)
    }
  }, [])

  useEffect(() => {
    return () => {
      cleanupRecorder()
    }
  }, [])

  useEffect(() => {
    statusRef.current = status
  }, [status])

  const featuredMatch = result?.anime.matches[0] ?? null
  const latestHistory = history.slice(0, 4)
  const microphoneCapability = getMicrophoneCapability()

  async function handleStartListening() {
    if (statusRef.current === 'recording' || statusRef.current === 'analyzing') {
      return
    }

    if (!microphoneCapability.available) {
      setStatus('error')
      setErrorMessage(microphoneCapability.message)
      return
    }

    try {
      cleanupRecorder()
      setStatus('recording')
      setErrorMessage(null)
      setRecordingCountdown(RECORDING_DURATION_SECONDS)

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          autoGainControl: false,
          echoCancellation: false,
          noiseSuppression: false,
        },
      })

      mediaStreamRef.current = stream
      pcmChunksRef.current = []
      recordingStartRef.current = Date.now()
      isStoppingRef.current = false

      const AudioContextClass = getAudioContextClass()

      if (!AudioContextClass) {
        throw new Error(
          'This browser cannot build an audio clip for recognition.',
        )
      }

      const audioContext = new AudioContextClass()
      audioContextRef.current = audioContext
      await audioContext.resume()

      const sourceNode = audioContext.createMediaStreamSource(stream)
      const processorNode = audioContext.createScriptProcessor(4_096, 1, 1)
      const gainNode = audioContext.createGain()
      gainNode.gain.value = 0

      sourceNodeRef.current = sourceNode
      processorNodeRef.current = processorNode
      gainNodeRef.current = gainNode

      processorNode.onaudioprocess = (event: AudioProcessingEvent) => {
        const channelData = event.inputBuffer.getChannelData(0)
        pcmChunksRef.current.push(new Float32Array(channelData))
      }

      sourceNode.connect(processorNode)
      processorNode.connect(gainNode)
      gainNode.connect(audioContext.destination)
      startCountdown()

      recordingTimeoutRef.current = window.setTimeout(() => {
        void stopRecording()
      }, RECORDING_DURATION_MS)
    } catch (error) {
      cleanupRecorder()
      setStatus('error')
      setErrorMessage(readableError(error))
    }
  }

  async function stopRecording() {
    if (statusRef.current !== 'recording' || isStoppingRef.current) {
      return
    }

    isStoppingRef.current = true
    clearTimer(recordingTimeoutRef.current)
    clearTimer(countdownRef.current)
    recordingTimeoutRef.current = null
    countdownRef.current = null

    const durationMs = recordingStartRef.current
      ? Math.max(Date.now() - recordingStartRef.current, 1_000)
      : RECORDING_DURATION_MS
    const sampleRate =
      audioContextRef.current?.sampleRate ?? DEFAULT_WAV_SAMPLE_RATE
    const chunks = pcmChunksRef.current.slice()

    cleanupRecorder()

    if (chunks.length === 0) {
      isStoppingRef.current = false
      setStatus('error')
      setErrorMessage('No usable audio was captured. Try moving closer to the music.')
      return
    }

    const clip = encodeWav(chunks, sampleRate)
    const file = new File([clip], 'weebwave-sample.wav', {
      type: 'audio/wav',
      lastModified: Date.now(),
    })

    try {
      await analyzeClip(file, 'audio/wav', durationMs)
    } finally {
      isStoppingRef.current = false
    }
  }

  async function analyzeClip(
    file: File,
    mimeType: string,
    durationMs = RECORDING_DURATION_MS,
  ) {
    setStatus('analyzing')
    setErrorMessage(null)

    try {
      const formData = new FormData()
      formData.append('clip', file)
      formData.append('source', 'microphone')
      formData.append('clipDurationMs', String(durationMs))
      formData.append('mimeType', mimeType)

      const response = await fetch('/api/identify', {
        method: 'POST',
        body: formData,
      })

      const payload = (await response.json()) as DetectionResponse | { message: string }

      if (!response.ok) {
        throw new Error(
          'message' in payload ? payload.message : 'Song identification failed.',
        )
      }

      startTransition(() => {
        setResult(payload as DetectionResponse)
        setStatus('success')
        setHistory((currentHistory) => {
          return saveDetectionHistory(currentHistory, payload as DetectionResponse)
        })
      })
    } catch (error) {
      setStatus('error')
      setErrorMessage(readableError(error))
    }
  }

  function startCountdown() {
    clearTimer(countdownRef.current)
    countdownRef.current = window.setInterval(() => {
      setRecordingCountdown((current) => Math.max(current - 1, 0))
    }, 1_000)
  }

  function cleanupRecorder() {
    clearTimer(recordingTimeoutRef.current)
    clearTimer(countdownRef.current)
    recordingTimeoutRef.current = null
    countdownRef.current = null

    recordingStartRef.current = null
    pcmChunksRef.current = []

    if (processorNodeRef.current) {
      processorNodeRef.current.onaudioprocess = null
      processorNodeRef.current.disconnect()
      processorNodeRef.current = null
    }

    if (sourceNodeRef.current) {
      sourceNodeRef.current.disconnect()
      sourceNodeRef.current = null
    }

    if (gainNodeRef.current) {
      gainNodeRef.current.disconnect()
      gainNodeRef.current = null
    }

    if (audioContextRef.current) {
      void audioContextRef.current.close()
      audioContextRef.current = null
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop())
      mediaStreamRef.current = null
    }
  }

  function resetSession() {
    cleanupRecorder()
    setStatus('idle')
    setErrorMessage(null)
    setResult(null)
    setRecordingCountdown(RECORDING_DURATION_SECONDS)
  }

  return (
    <main className="shell">
      <div className="backdrop backdrop-left" aria-hidden="true" />
      <div className="backdrop backdrop-right" aria-hidden="true" />

      <section className="hero-panel reveal-panel">
        <div className="hero-copy">
          <h1>Anime Signal Scanner</h1>
          <p className="lead">
            Hold your phone near the music. The app identifies the track, checks
            whether it belongs to an anime, and tells you if it was used as an
            opening, ending, or another kind of theme.
          </p>

          {!microphoneCapability.available ? (
            <div className="notice-banner">
              <p className="notice-title">Live listening needs a secure origin</p>
              <p>{microphoneCapability.message}</p>
            </div>
          ) : null}

          <div className="hero-actions">
            <button
              className="primary-action"
              type="button"
              onClick={handleStartListening}
              disabled={status === 'recording' || status === 'analyzing'}
            >
              {status === 'recording'
                ? `Listening ${recordingCountdown}s`
                : status === 'analyzing'
                  ? 'Analyzing the clip'
                  : 'Listen now'}
            </button>

            {status === 'recording' ? (
              <button className="ghost-action" type="button" onClick={stopRecording}>
                Stop early
              </button>
            ) : (
              <button className="ghost-action" type="button" onClick={resetSession}>
                Clear result
              </button>
            )}
          </div>

          <div className="status-strip">
            <div className="status-label">Now playing scanner</div>
            <div className={`status-pill status-${status}`}>
              {status === 'idle' && 'Standing by'}
              {status === 'recording' && 'Capturing ambient audio'}
              {status === 'analyzing' && 'Looking up song fingerprints'}
              {status === 'success' && 'Result locked'}
              {status === 'error' && 'Signal lost'}
            </div>
          </div>
        </div>
      </section>

      <section className="grid">
        <article className="result-panel reveal-panel">
          <div className="panel-header">
            <h2>Recognition Result</h2>
          </div>

          {result ? (
            <div className="result-card">
              <div className="result-topline">
                <div>
                  <p className="result-label">Song</p>
                  <h3>{result.track.title}</h3>
                  <p className="result-meta">{result.track.artist}</p>
                </div>
                {result.track.artworkUrl ? (
                  <img
                    className="cover-art"
                    src={result.track.artworkUrl}
                    alt={`${result.track.title} artwork`}
                  />
                ) : (
                  <div className="cover-art placeholder">WW</div>
                )}
              </div>

              <dl className="detail-grid">
                <div>
                  <dt>Album</dt>
                  <dd>{result.track.album || 'Unknown release'}</dd>
                </div>
                <div>
                  <dt>Released</dt>
                  <dd>{formatReleaseDate(result.track.releaseDate)}</dd>
                </div>
                <div>
                  <dt>Label</dt>
                  <dd>{result.track.label || 'Unavailable'}</dd>
                </div>
                <div>
                  <dt>Clip source</dt>
                  <dd>{result.source === 'microphone' ? 'Microphone capture' : 'Uploaded file'}</dd>
                </div>
              </dl>

              {result.track.songLink ? (
                <a
                  className="external-link"
                  href={result.track.songLink}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open song reference
                </a>
              ) : null}

              {result.anime.isAnimeSong && featuredMatch ? (
                <section className="anime-banner">
                  <p className="anime-chip">{featuredMatch.usageLabel}</p>
                  <h4>{featuredMatch.animeTitle}</h4>
                  <p>
                    {featuredMatch.themeSequence
                      ? `${featuredMatch.usageLabel} ${featuredMatch.themeSequence}`
                      : featuredMatch.usageLabel}
                    {featuredMatch.animeYear
                      ? ` • ${featuredMatch.animeYear}`
                      : ''}
                  </p>
                  <p className="synopsis">
                    {featuredMatch.animeSynopsis || 'Theme metadata found, but no synopsis was supplied.'}
                  </p>
                </section>
              ) : (
                <section className="plain-banner">
                  <p className="anime-chip neutral">Non-anime song</p>
                  <p>
                    No anime-theme match surfaced for this recognition, so only the
                    track metadata is shown.
                  </p>
                </section>
              )}
            </div>
          ) : (
            <div className="empty-panel">
              <p className="empty-title">No scan yet</p>
              <p>
                Start a live listen. An 8 second recording with clear music usually
                works best.
              </p>
            </div>
          )}

          {errorMessage ? <p className="error-banner">{errorMessage}</p> : null}
        </article>

        <article className="insight-panel reveal-panel">
          <div className="panel-header">
            <h2>Anime Verdict</h2>
          </div>

          <div className="insight-body">
            {result?.anime.isAnimeSong ? (
              <div className="match-list">
                {result.anime.matches.map((match) => (
                  <article className="match-card" key={`${match.slug}-${match.animeTitle}`}>
                    <div className="match-heading">
                      <span className="usage-pill">{match.usageLabel}</span>
                      <span className="confidence-pill">
                        {Math.round(match.matchScore * 100)}%
                      </span>
                    </div>
                    <h3>{match.animeTitle}</h3>
                    <p>
                      {match.themeSequence
                        ? `${match.usageLabel} ${match.themeSequence}`
                        : match.usageLabel}
                    </p>
                    <p className="synopsis">
                      {match.animeSynopsis || 'No synopsis available from the theme database.'}
                    </p>
                  </article>
                ))}
              </div>
            ) : (
              <div className="empty-panel alt">
                <p className="empty-title">Waiting for an anime hit</p>
                <p>
                  When the song belongs to an anime, this panel shows the series and how
                  the song was used.
                </p>
                <div className="legend">
                  <span>Opening</span>
                  <span>Ending</span>
                  <span>Insert song</span>
                  <span>Other theme use</span>
                </div>
              </div>
            )}
          </div>
        </article>
      </section>

      <section className="info-grid">
        <article className="info-card reveal-panel">
          <div className="panel-header compact">
            <h2>Recent Scans</h2>
          </div>
          {latestHistory.length > 0 ? (
            <ul className="history-list">
              {latestHistory.map((entry) => (
                <li key={entry.id}>
                  <span>{entry.track.title}</span>
                  <span>{entry.anime.matches[0]?.animeTitle || 'Non-anime'}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>No local history yet.</p>
          )}
        </article>
      </section>
    </main>
  )
}

function formatReleaseDate(releaseDate?: string | null) {
  if (!releaseDate) {
    return 'Unknown'
  }

  const parsedDate = new Date(releaseDate)

  if (Number.isNaN(parsedDate.getTime())) {
    return releaseDate
  }

  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(parsedDate)
}

function saveDetectionHistory(
  currentHistory: DetectionHistoryEntry[],
  detection: DetectionResponse,
) {
  const nextEntry: DetectionHistoryEntry = {
    ...detection,
    id: `${Date.now()}-${crypto.randomUUID()}`,
  }
  const nextHistory = [nextEntry, ...currentHistory].slice(0, MAX_HISTORY_ITEMS)

  window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(nextHistory))

  return nextHistory
}

function readableError(error: unknown) {
  if (error instanceof Error) {
    return error.message
  }

  return 'Something went wrong while processing the clip.'
}

function getMicrophoneCapability() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      available: false,
      message: 'Microphone availability could not be determined in this environment.',
    }
  }

  const isLocalhost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '::1'
  const hasSecureOrigin = window.isSecureContext || isLocalhost
  const hasGetUserMedia =
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  const hasAudioContext = Boolean(getAudioContextClass())

  if (!hasSecureOrigin) {
    return {
      available: false,
      message:
        'This browser hides microphone access on plain HTTP. Open WeebWave over HTTPS or localhost.',
    }
  }

  if (!hasGetUserMedia) {
    return {
      available: false,
      message:
        'This browser does not expose microphone capture here. Use Safari or Chrome on a secure origin.',
    }
  }

  if (!hasAudioContext) {
    return {
      available: false,
      message:
        'This browser cannot record audio clips for scanning.',
    }
  }

  return {
    available: true,
    message: '',
  }
}

function getAudioContextClass() {
  const browserWindow = globalThis as typeof globalThis & {
    webkitAudioContext?: typeof AudioContext
  }

  return browserWindow.AudioContext ?? browserWindow.webkitAudioContext ?? null
}

function encodeWav(chunks: Float32Array[], sampleRate: number) {
  const totalSamples = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const pcmData = new Int16Array(totalSamples)
  let offset = 0

  for (const chunk of chunks) {
    for (let index = 0; index < chunk.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, chunk[index]))
      pcmData[offset] =
        sample < 0 ? sample * 0x8000 : sample * 0x7fff
      offset += 1
    }
  }

  const wavBuffer = new ArrayBuffer(44 + pcmData.byteLength)
  const view = new DataView(wavBuffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + pcmData.byteLength, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(view, 36, 'data')
  view.setUint32(40, pcmData.byteLength, true)

  for (let index = 0; index < pcmData.length; index += 1) {
    view.setInt16(44 + index * 2, pcmData[index], true)
  }

  return new Blob([wavBuffer], { type: 'audio/wav' })
}

function writeAscii(view: DataView, offset: number, value: string) {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index))
  }
}

function clearTimer(timer: number | null) {
  if (timer !== null) {
    window.clearInterval(timer)
    window.clearTimeout(timer)
  }
}

export default App
