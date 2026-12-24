import Image from "next/image";

type FigureProps = {
  src: string;
  alt: string;
  width: number;
  height: number;
  priority?: boolean;
};

export function Figure({ src, alt, width, height, priority }: FigureProps) {
  return (
    <Image
      className="figure"
      src={src}
      alt={alt}
      width={width}
      height={height}
      priority={priority}
      sizes="(min-width: 64rem) 36rem, 100vw"
    />
  );
}
