export type DetectionSource = 'microphone' | 'upload'

export interface TrackDetails {
  title: string
  artist: string
  album?: string | null
  releaseDate?: string | null
  label?: string | null
  timecode?: string | null
  songLink?: string | null
  artworkUrl?: string | null
  confidence?: number | null
}

export interface AnimeThemeMatch {
  animeTitle: string
  animeYear?: number | null
  animeSynopsis?: string | null
  usageType: string
  usageLabel: string
  themeSequence?: number | null
  slug: string
  matchScore: number
}

export interface AnimeDetails {
  isAnimeSong: boolean
  confidence: number
  matches: AnimeThemeMatch[]
}

export interface DetectionResponse {
  analyzedAt: string
  source: DetectionSource
  clipDurationMs: number
  track: TrackDetails
  anime: AnimeDetails
}

export interface DetectionHistoryEntry extends DetectionResponse {
  id: string
}
