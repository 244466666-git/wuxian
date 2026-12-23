from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"
SOURCE = BUILD / "icon-source.png"
RENDERER_ASSET = ROOT / "src" / "renderer" / "src" / "assets" / "wuxian-icon.png"
ICON_SIZES = [256, 128, 64, 48, 32, 24, 16]


def square_icon(size: int = 256) -> Image.Image:
    if not SOURCE.exists():
        raise SystemExit(f"Missing icon source: {SOURCE}")
    with Image.open(SOURCE) as source:
        image = source.convert("RGBA")
        side = min(image.width, image.height)
        left = (image.width - side) // 2
        top = (image.height - side) // 2
        image = image.crop((left, top, left + side, top + side))
        if image.width != size:
            image = image.resize((size, size), Image.Resampling.LANCZOS)
        return image


def main() -> None:
    BUILD.mkdir(parents=True, exist_ok=True)
    RENDERER_ASSET.parent.mkdir(parents=True, exist_ok=True)

    large = square_icon(256)
    large.save(BUILD / "icon.png", optimize=True)
    large.save(RENDERER_ASSET, optimize=True)
    large.save(BUILD / "icon.ico", format="ICO", sizes=[(size, size) for size in ICON_SIZES])
    print(BUILD / "icon.ico")
    print(RENDERER_ASSET)


if __name__ == "__main__":
    main()
