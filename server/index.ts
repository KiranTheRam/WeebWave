import 'dotenv/config'
import express from 'express'
import multer from 'multer'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const app = express()
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024,
  },
})

const PORT = Number(process.env.PORT || 8787)
const AUDD_API_TOKEN = process.env.AUDD_API_TOKEN

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const distDirectory = path.resolve(__dirname, '../dist')

app.use(express.json())

app.get('/api/health', (_request, response) => {
  response.json({
    ok: true,
    configured: Boolean(AUDD_API_TOKEN),
  })
})

app.post('/api/identify', upload.single('clip'), async (request, response) => {
  try {
    if (!AUDD_API_TOKEN) {
      response.status(500).json({
        message:
          'The server is missing AUDD_API_TOKEN. Add it to your environment before scanning.',
      })
      return
    }

    if (!request.file) {
      response.status(400).json({
        message: 'No audio clip was uploaded.',
      })
      return
    }

    const source = request.body.source === 'upload' ? 'upload' : 'microphone'
    const clipDurationMs = Number(request.body.clipDurationMs || 0)
    const track = await identifyTrack(request.file)

    if (!track) {
      response.status(404).json({
        message:
          'No song could be recognized from that clip. Try a louder or cleaner sample.',
      })
      return
    }

    const anime = await resolveAnimeTheme(track.title, track.artist)

    response.json({
      analyzedAt: new Date().toISOString(),
      source,
      clipDurationMs,
      track,
      anime,
    })
  } catch (error) {
    response.status(500).json({
      message: toErrorMessage(error),
    })
  }
})

if (process.env.NODE_ENV === 'production') {
  app.use(express.static(distDirectory))

  app.use((_request, response) => {
    response.sendFile(path.join(distDirectory, 'index.html'))
  })
}

app.listen(PORT, () => {
  console.log(`WeebWave server listening on http://localhost:${PORT}`)
})

async function identifyTrack(file: Express.Multer.File) {
  const formData = new FormData()
  formData.set('api_token', AUDD_API_TOKEN!)
  formData.set('return', 'apple_music,spotify')
  formData.set(
    'file',
    new Blob([file.buffer], { type: file.mimetype || 'audio/webm' }),
    file.originalname || 'weebwave-sample.webm',
  )

  const response = await fetch('https://api.audd.io/', {
    method: 'POST',
    body: formData,
  })

  if (!response.ok) {
    throw new Error(`AudD request failed with status ${response.status}.`)
  }

  const payload = (await response.json()) as AuddResponse

  if (payload.status !== 'success') {
    throw new Error(
      payload.error?.error_message || 'AudD could not process the uploaded audio.',
    )
  }

  if (!payload.result) {
    return null
  }

  return {
    title: payload.result.title,
    artist: payload.result.artist,
    album: payload.result.album || null,
    releaseDate: payload.result.release_date || null,
    label: payload.result.label || null,
    timecode: payload.result.timecode || null,
    songLink: payload.result.song_link || null,
    artworkUrl: pickArtworkUrl(payload.result),
    confidence: payload.result.score ?? null,
  }
}

async function resolveAnimeTheme(title: string, artist: string) {
  const songCandidates = await getAnimeThemeCandidates(title)

  const rankedMatches = songCandidates
    .map((song) => rankAnimeThemeSong(song, title, artist))
    .filter((song) => song.totalScore >= 0.72 || song.titleScore >= 0.88)
    .sort((left, right) => right.totalScore - left.totalScore)
    .slice(0, 5)

  const matches = rankedMatches.flatMap((match) =>
    match.song.animethemes.map((theme) => ({
      animeTitle: theme.anime.name,
      animeYear: theme.anime.year ?? null,
      animeSynopsis: theme.anime.synopsis ?? null,
      usageType: theme.type,
      usageLabel: humanizeThemeType(theme.type),
      themeSequence: theme.sequence ?? null,
      slug: theme.slug,
      matchScore: Number(match.totalScore.toFixed(2)),
    })),
  )

  return {
    isAnimeSong: matches.length > 0,
    confidence: matches[0]?.matchScore ?? 0,
    matches,
  }
}

async function getAnimeThemeCandidates(title: string) {
  const titleVariants = buildTitleVariants(title)

  for (const variant of titleVariants) {
    const params = new URLSearchParams({
      include: 'artists,animethemes.anime',
      'page[size]': '6',
    })
    params.set('filter[title]', variant)

    const response = await fetch(`https://api.animethemes.moe/song?${params}`)

    if (!response.ok) {
      continue
    }

    const payload = (await response.json()) as AnimeThemesSongResponse

    if (payload.songs.length > 0) {
      return payload.songs
    }
  }

  return []
}

function buildTitleVariants(title: string) {
  const trimmed = title.trim()
  const withoutFeat = trimmed.replace(/\s+\((feat|ft)\..*?\)$/i, '')
  const withoutTrailingBrackets = withoutFeat.replace(/\s+\(.*?\)\s*$/g, '')
  const withoutSlashSuffix = withoutTrailingBrackets.replace(/\s+[-/:].*$/, '')

  return Array.from(
    new Set(
      [trimmed, withoutFeat, withoutTrailingBrackets, withoutSlashSuffix].filter(
        (value) => value.length >= 2,
      ),
    ),
  )
}

function rankAnimeThemeSong(
  song: AnimeThemeSong,
  detectedTitle: string,
  detectedArtist: string,
) {
  const titleScore = fuzzyScore(song.title, detectedTitle)
  const artistScore = Math.max(
    ...song.artists.map((candidate) => fuzzyScore(candidate.name, detectedArtist)),
    song.artists.length === 0 ? 0.35 : 0,
  )
  const totalScore = titleScore * 0.75 + artistScore * 0.25

  return {
    song,
    titleScore,
    artistScore,
    totalScore,
  }
}

function fuzzyScore(left: string, right: string) {
  const normalizedLeft = normalizeText(left)
  const normalizedRight = normalizeText(right)

  if (!normalizedLeft || !normalizedRight) {
    return 0
  }

  if (normalizedLeft === normalizedRight) {
    return 1
  }

  if (
    normalizedLeft.includes(normalizedRight) ||
    normalizedRight.includes(normalizedLeft)
  ) {
    return 0.92
  }

  const leftTokens = normalizedLeft.split(' ')
  const rightTokens = normalizedRight.split(' ')
  const sharedTokens = leftTokens.filter((token) => rightTokens.includes(token))
  const overlapScore =
    (sharedTokens.length * 2) / (leftTokens.length + rightTokens.length)

  return Math.max(overlapScore, diceCoefficient(normalizedLeft, normalizedRight))
}

function normalizeText(value: string) {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\b(feat|ft|featuring)\b.*/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function diceCoefficient(left: string, right: string) {
  if (left.length < 2 || right.length < 2) {
    return 0
  }

  const leftBigrams = buildBigrams(left)
  const rightBigrams = buildBigrams(right)
  let overlap = 0

  for (const [bigram, count] of leftBigrams.entries()) {
    const rightCount = rightBigrams.get(bigram) ?? 0
    overlap += Math.min(count, rightCount)
  }

  return (2 * overlap) / (countMapValues(leftBigrams) + countMapValues(rightBigrams))
}

function buildBigrams(value: string) {
  const bigrams = new Map<string, number>()

  for (let index = 0; index < value.length - 1; index += 1) {
    const chunk = value.slice(index, index + 2)
    bigrams.set(chunk, (bigrams.get(chunk) ?? 0) + 1)
  }

  return bigrams
}

function countMapValues(map: Map<string, number>) {
  let total = 0

  for (const value of map.values()) {
    total += value
  }

  return total
}

function humanizeThemeType(type: string) {
  if (type === 'OP') {
    return 'Opening'
  }

  if (type === 'ED') {
    return 'Ending'
  }

  if (type === 'IN') {
    return 'Insert Song'
  }

  return 'Other theme use'
}

function pickArtworkUrl(result: AuddTrackResult) {
  if (result.apple_music?.artwork?.url) {
    return result.apple_music.artwork.url.replace('{w}', '512').replace('{h}', '512')
  }

  return result.spotify?.album?.images?.[0]?.url ?? null
}

function toErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message
  }

  return 'Unexpected server error.'
}

interface AuddResponse {
  status: 'success' | 'error'
  result: AuddTrackResult | null
  error?: {
    error_message?: string
  }
}

interface AuddTrackResult {
  album?: string | null
  apple_music?: {
    artwork?: {
      url?: string
    }
  }
  artist: string
  label?: string | null
  release_date?: string | null
  score?: number | null
  song_link?: string | null
  spotify?: {
    album?: {
      images?: Array<{
        url: string
      }>
    }
  }
  timecode?: string | null
  title: string
}

interface AnimeThemesSongResponse {
  songs: AnimeThemeSong[]
}

interface AnimeThemeSong {
  title: string
  artists: Array<{
    name: string
  }>
  animethemes: Array<{
    slug: string
    sequence: number | null
    type: string
    anime: {
      name: string
      synopsis: string | null
      year: number | null
    }
  }>
}
