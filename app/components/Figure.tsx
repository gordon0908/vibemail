import Image from "next/image";

type FigureProps = {
  src: string;
  alt: string;
  width: number;
  height: number;
  preload?: boolean;
};

export function Figure({ src, alt, width, height, preload }: FigureProps) {
  return (
    <Image
      className="figure"
      src={src}
      alt={alt}
      width={width}
      height={height}
      preload={preload}
      fetchPriority={preload ? "high" : undefined}
      sizes="(min-width: 64rem) 36rem, 100vw"
    />
  );
}
