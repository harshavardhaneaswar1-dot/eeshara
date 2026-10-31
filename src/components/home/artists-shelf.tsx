import { ArtistCard, ARTIST_CARD_WIDTH } from '@/components/home/artist-card';
import { ShelfList } from '@/components/home/shelf';
import { useTopArtists } from '@/hooks/use-top-artists';
import type { LanguageCode } from '@/state/preferences';

type ArtistsShelfProps = {
  language: LanguageCode;
  onPressArtist: (name: string) => void;
};

/**
 * The shelf builds itself from JioSaavn: the singers credited on the
 * language's trending songs, ranked by play counts, each verified against
 * the artist search — that verification also delivers the photos, so cards
 * flip from initial-letter circles to real faces as each batch lands. The
 * curated static list is the offline fallback; see `useTopArtists`.
 */
export function ArtistsShelf({ language, onPressArtist }: ArtistsShelfProps) {
  const { names, images } = useTopArtists(language);

  return (
    <ShelfList
      data={names}
      keyExtractor={(name) => name}
      artworkOf={(name) => images[name]}
      renderItem={({ item }) => (
        <ArtistCard name={item} image={images[item]} onPress={() => onPressArtist(item)} />
      )}
      itemSize={ARTIST_CARD_WIDTH}
    />
  );
}
