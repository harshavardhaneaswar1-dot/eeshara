import { ArtistCard, ARTIST_CARD_WIDTH } from '@/components/home/artist-card';
import { ShelfList } from '@/components/home/shelf';
import { useArtistImages } from '@/hooks/use-artist-images';
import { topArtistsFor } from '@/data/top-artists';
import type { LanguageCode } from '@/state/preferences';

type ArtistsShelfProps = {
  language: LanguageCode;
  onPressArtist: (name: string) => void;
};

/**
 * Curated top-singer shelf for the active language. The list is static, so
 * this section never renders empty; photos resolve progressively behind
 * initial-letter placeholders.
 */
export function ArtistsShelf({ language, onPressArtist }: ArtistsShelfProps) {
  const names = topArtistsFor(language);
  const images = useArtistImages(names);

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
