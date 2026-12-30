import React, { useEffect, useState } from 'react';
import { Package } from 'lucide-react';

interface ProductImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  sizes?: string;
  fallbackIconClassName?: string;
  showPlaceholderLabel?: boolean;
}

const getImageUrl = (src: string): string => {
  if (!src.startsWith('/assets/')) {
    return src;
  }

  return `${import.meta.env.BASE_URL}${src.slice(1)}`;
};

const getWebpSrcSet = (src: string): string | undefined => {
  if (
    !/^\/assets\/(?:products|categories)\/.+\.jpe?g$/i.test(src) ||
    src.startsWith('/assets/products/pdf_')
  ) {
    return undefined;
  }

  const webpSrc = src.replace(/\.jpe?g$/i, '.webp');
  return `${getImageUrl(webpSrc.replace(/\.webp$/i, '.320.webp'))} 320w, ${getImageUrl(
    webpSrc.replace(/\.webp$/i, '.640.webp')
  )} 640w`;
};

/**
 * Clean, consistent studio product image renderer:
 * - Always uses `object-contain` centered inside pure white containers (never stretches or crops).
 * - Displays a clean neutral placeholder if the image is unavailable or fails to load.
 */
export const ProductImage: React.FC<ProductImageProps> = ({
  src,
  alt,
  className = '',
  sizes = '(max-width: 640px) 160px, 180px',
  fallbackIconClassName = 'h-7 w-7 text-[#9EA29A]',
  showPlaceholderLabel = false,
}) => {
  const [failed, setFailed] = useState(false);
  const [useOriginal, setUseOriginal] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    setUseOriginal(false);
    setLoaded(false);
  }, [src]);

  if (!src || !src.trim() || failed) {
    return (
      <div
        className="flex h-full w-full flex-col items-center justify-center gap-1 bg-white text-center"
        role="img"
        aria-label={alt}
      >
        <Package className={fallbackIconClassName} />
        {showPlaceholderLabel && (
          <span className="text-[10px] font-medium text-[#8E938B]">
            Image pending
          </span>
        )}
      </div>
    );
  }

  const imageUrl = getImageUrl(src);
  const webpSrcSet = getWebpSrcSet(src);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#F8F5EE]">
      <picture className="relative block h-full w-full">
        {webpSrcSet && !useOriginal && (
          <source type="image/webp" srcSet={webpSrcSet} sizes={sizes} />
        )}
        <img
          src={imageUrl}
          alt={alt}
          width={320}
          height={320}
          loading="lazy"
          decoding="async"
          sizes={sizes}
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => {
            if (webpSrcSet && !useOriginal) {
              setUseOriginal(true);
            } else {
              setFailed(true);
            }
          }}
          className={`product-image transition-opacity duration-200 ${
            loaded ? 'opacity-100' : 'opacity-0'
          } ${className}`.trim()}
        />
      </picture>
      {!loaded && (
        <span
          className="absolute inset-0 animate-pulse bg-[#F8F5EE]"
          aria-hidden="true"
        />
      )}
    </div>
  );
};
