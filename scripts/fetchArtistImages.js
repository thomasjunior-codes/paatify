import fs from 'fs'
import path from 'path'
import sharp from 'sharp'

const publicDir = path.resolve(process.cwd(), 'public')
const songsFile = path.join(publicDir, 'songs.json')
const artistsFile = path.join(publicDir, 'artists.json')
const imagesDir = path.join(publicDir, 'artists')
const IMAGE_SIZE = 320

// Wikimedia asks API clients to identify themselves
const USER_AGENT = 'PaatifyArtistImages/1.0 (https://github.com/thomasjunior-codes/paatify)'

// Artist name as written in songs.json -> Wikidata item. The photo is the item's
// "image" (P18), which is always a freely licensed file on Wikimedia Commons.
// Add new artists here; ones without a photo on Wikidata keep their initials.
const ARTISTS = {
  'S.P. Balasubrahmanyam': 'Q2049688',
  'S. Janaki': 'Q2051296',
  'K.J. Yesudas': 'Q2051849',
  'K.S. Chitra': 'Q2049950',
  'Malaysia Vasudevan': 'Q3524165',
  'P. Susheela': 'Q2050197',
  'Kamal Haasan': 'Q381477',
  'Ilaiyaraaja': 'Q2720141',
  'Mano': 'Q3521030',
  'Minmini': 'Q6867888',
  'T.M. Sounderarajan': 'Q7484728',
}

const slugFor = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const stripHtml = (html = '') =>
  html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/\s+/g, ' ').trim()

const request = async (url) => {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`)
  return res
}

const getJson = async (url) => (await request(url)).json()

// Commons file name of the item's photo, or null
const photoFileFor = async (wikidataId) => {
  const data = await getJson(
    `https://www.wikidata.org/w/api.php?action=wbgetclaims&format=json&property=P18&entity=${wikidataId}`
  )
  return data.claims?.P18?.[0]?.mainsnak?.datavalue?.value ?? null
}

// A resized copy of the file plus who made it and under which licence
const photoInfoFor = async (fileName) => {
  const data = await getJson(
    'https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo' +
      `&iiprop=url|extmetadata&iiurlwidth=${IMAGE_SIZE * 2}&titles=${encodeURIComponent(`File:${fileName}`)}`
  )
  const info = Object.values(data.query.pages)[0]?.imageinfo?.[0]
  if (!info) throw new Error(`No image info for File:${fileName}`)
  const meta = info.extmetadata ?? {}
  return {
    url: info.thumburl ?? info.url,
    credit: {
      author: stripHtml(meta.Artist?.value) || 'Unknown author',
      license: stripHtml(meta.LicenseShortName?.value) || 'See source',
      source: info.descriptionurl,
    },
  }
}

const fetchArtistImages = async () => {
  console.log('Fetching artist photos from Wikimedia Commons...')
  const songs = JSON.parse(fs.readFileSync(songsFile, 'utf-8'))
  const previous = fs.existsSync(artistsFile) ? JSON.parse(fs.readFileSync(artistsFile, 'utf-8')) : {}
  fs.mkdirSync(imagesDir, { recursive: true })

  const names = new Set(songs.flatMap((song) => song.artist.split(',').map((name) => name.trim()).filter(Boolean)))
  const artists = {}

  for (const name of [...names].sort()) {
    const wikidataId = ARTISTS[name]
    if (!wikidataId) {
      console.log(`  - ${name}: not in ARTISTS (scripts/fetchArtistImages.js), keeping initials`)
      continue
    }

    try {
      const fileName = await photoFileFor(wikidataId)
      if (!fileName) {
        console.log(`  - ${name}: no photo on Wikidata, keeping initials`)
        continue
      }

      const image = `artists/${slugFor(name)}.jpg`
      const imagePath = path.join(publicDir, image)
      const known = previous[name]
      if (known?.file === fileName && fs.existsSync(imagePath)) {
        artists[name] = known
        console.log(`  ✓ ${name}: unchanged`)
        continue
      }

      const { url, credit } = await photoInfoFor(fileName)
      const original = Buffer.from(await (await request(url)).arrayBuffer())
      // Tall photos are usually full-length portraits with the face near the top
      const { width, height } = await sharp(original).metadata()
      const position = height > width * 1.2 ? 'top' : sharp.strategy.attention
      await sharp(original)
        .resize(IMAGE_SIZE, IMAGE_SIZE, { fit: 'cover', position })
        .jpeg({ quality: 82, mozjpeg: true })
        .toFile(imagePath)

      artists[name] = { image, file: fileName, credit }
      console.log(`  ✓ ${name}: ${fileName} (${credit.license}, ${credit.author})`)
    } catch (error) {
      console.warn(`  ! ${name}: ${error.message}`)
      if (previous[name]) artists[name] = previous[name]
    }
  }

  // Remove photos of artists that are no longer listed
  const used = new Set(Object.values(artists).map((artist) => path.basename(artist.image)))
  for (const file of fs.readdirSync(imagesDir)) {
    if (file.endsWith('.jpg') && !used.has(file)) fs.rmSync(path.join(imagesDir, file))
  }

  fs.writeFileSync(artistsFile, JSON.stringify(artists, null, 2) + '\n', 'utf-8')
  console.log(`✓ ${Object.keys(artists).length} artist photo(s) in public/artists`)
}

fetchArtistImages().catch((error) => {
  console.error('✗ Error fetching artist photos:', error.message)
  process.exitCode = 1
})
