"""A project's own photos: what an upload must be, and how a page that shows photos is stored.

An upload is untrusted bytes. Only a plain JPEG is accepted, and it is rewritten segment by segment so that
nothing but the picture survives: camera data, location, thumbnails, comments and anything after the end of
the image are dropped. No image library is needed and nothing is decoded on the server.

The model never receives a photo. It sees an id such as "photo_2" and the description its owner typed.
"""

from __future__ import annotations

import base64
import re

PHOTO_ID = re.compile(r"^photo_[1-9][0-9]?$")
MAX_PHOTOS = 8                    # per project, counting only photos that can still be placed
MAX_STORED = 24                   # per project, counting removed photos that earlier versions still show
MAX_PHOTO_BYTES = 400 * 1024      # after the browser has resized it
MAX_SIDE, MIN_SIDE = 4096, 32
MAX_DESCRIPTION = 120
# The upload travels as base64 inside JSON: four characters for every three bytes, plus the description and punctuation.
MAX_UPLOAD_BODY = (MAX_PHOTO_BYTES * 4) // 3 + 4096
DATA_PREFIX = "data:image/jpeg;base64,"

_KEEP_APP = {0xE0: b"JFIF\x00", 0xE2: b"ICC_PROFILE\x00", 0xEE: b"Adobe"}   # pixel density, colour profile, colour transform
_TABLES = {0xDB, 0xC4, 0xDD}                                                 # quantisation, Huffman, restart interval
_FRAMES = {0xC0, 0xC1, 0xC2}                                                 # baseline, extended and progressive pictures
_DROP = set(range(0xE0, 0xF0)) | {0xFE}                                      # every other application segment, and comments


class PhotoError(ValueError):
    """An upload that is refused. `code` and `message` are safe to show."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


def _bad(reason: str = "") -> PhotoError:
    return PhotoError("photo_unreadable", "That file is not a photo this builder can use. Try a JPEG or PNG from your camera roll.")


def clean_jpeg(data: bytes) -> tuple[bytes, int, int]:
    """Return (the picture with every metadata segment removed, width, height) or raise PhotoError."""
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        raise _bad()
    out = bytearray(b"\xff\xd8")
    i, n = 2, len(data)
    size: tuple[int, int] | None = None
    scans = 0
    while True:
        if i + 2 > n or data[i] != 0xFF:
            raise _bad()
        while i + 2 < n and data[i + 1] == 0xFF:
            i += 1                                   # fill bytes before a marker
        marker = data[i + 1]
        if marker == 0xD9:                           # end of image: whatever follows is not part of the picture
            out += b"\xff\xd9"
            break
        if i + 4 > n:
            raise _bad()
        length = int.from_bytes(data[i + 2:i + 4], "big")
        end = i + 2 + length
        if length < 2 or end > n:
            raise _bad()
        segment, body = data[i:end], data[i + 4:end]
        if marker in _FRAMES:
            if size is not None or len(body) < 6 or body[0] != 8 or body[5] not in (1, 3) or len(body) != 6 + 3 * body[5]:
                raise _bad()
            size = (int.from_bytes(body[3:5], "big"), int.from_bytes(body[1:3], "big"))
            out += segment
        elif marker in _TABLES:
            out += segment
        elif marker in _KEEP_APP and body.startswith(_KEEP_APP[marker]):
            out += segment
        elif marker in _DROP:
            pass
        elif marker == 0xDA:                         # a scan: its header, then compressed data up to the next real marker
            if size is None:
                raise _bad()
            j = end
            while True:
                j = data.find(b"\xff", j)
                if j < 0 or j + 1 >= n:
                    raise _bad()
                follower = data[j + 1]
                if follower == 0x00 or 0xD0 <= follower <= 0xD7:
                    j += 2                           # a stuffed byte or a restart marker stays inside the scan
                elif follower == 0xFF:
                    j += 1
                else:
                    break
            out += data[i:j]
            scans += 1
            i = j
            continue
        else:                                        # lossless, arithmetic-coded and hierarchical JPEGs, and anything unknown
            raise _bad()
        i = end
    if size is None or not scans:
        raise _bad()
    width, height = size
    if min(width, height) < MIN_SIDE or max(width, height) > MAX_SIDE:
        raise PhotoError("photo_dimensions", f"Photos must be between {MIN_SIDE} and {MAX_SIDE} pixels on each side.")
    if len(out) > MAX_PHOTO_BYTES:
        raise PhotoError("photo_too_large", "That photo is too large after resizing. Try a smaller one.")
    return bytes(out), width, height


def decode_upload(text: str) -> bytes:
    """The base64 body of an upload. Strict: no line breaks, no data: prefix, no stray characters."""
    if len(text) > (MAX_PHOTO_BYTES * 4) // 3 + 2048:
        raise PhotoError("photo_too_large", "That photo is too large after resizing. Try a smaller one.")
    try:
        return base64.b64decode(text, validate=True)
    except ValueError:
        raise _bad() from None


def data_uri(body: bytes) -> str:
    return DATA_PREFIX + base64.b64encode(body).decode("ascii")


def shape(width: int, height: int) -> str:
    ratio = width / height
    return "landscape" if ratio > 1.15 else "portrait" if ratio < 0.87 else "square"


# ───────── storing a page that shows photos ─────────
#
# A photo is stored once per project, not once per version. The saved page keeps a short marker where each photo's
# bytes go; reading a version puts the bytes back and the result is checked against the version's SHA-256, so a
# version is still exactly the bytes that were built. Text on the page can never contain a raw double quote
# (the renderer escapes it), so a marker can only be something the renderer wrote.

_MARK = re.compile(rb'src="data:image/jpeg;base64,~(photo_[1-9][0-9]?)~"')


def pack(page: bytes, photos: dict[str, bytes]) -> bytes:
    """Replace each embedded photo with its marker. `photos` maps id to the stored picture bytes."""
    packed = page
    for photo_id, body in photos.items():
        packed = packed.replace(f'src="{data_uri(body)}"'.encode("ascii"), f'src="{DATA_PREFIX}~{photo_id}~"'.encode("ascii"))
    return packed


def unpack(packed: bytes, photos: dict[str, bytes]) -> bytes:
    """Put the photos back. A marker for a photo that is not supplied is left alone, and the hash check then fails."""
    def restore(match: re.Match) -> bytes:
        body = photos.get(match.group(1).decode("ascii"))
        return match.group(0) if body is None else f'src="{data_uri(body)}"'.encode("ascii")
    return _MARK.sub(restore, packed)


def marked(packed: bytes) -> list[str]:
    """The photo ids a stored page needs, in order of first use."""
    seen: list[str] = []
    for match in _MARK.finditer(packed):
        photo_id = match.group(1).decode("ascii")
        if photo_id not in seen:
            seen.append(photo_id)
    return seen
