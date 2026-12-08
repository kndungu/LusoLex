"""Read SRT/WebVTT and identify surface tokens without changing cue text."""

from dataclasses import dataclass
from hashlib import sha256
from html import unescape
import re
import unicodedata


TIMING = re.compile(r"(\d{1,}:\d{2}:\d{2}[,.]\d{3}|\d{2}:\d{2}\.\d{3})[ \t]+-->[ \t]+(\d{1,}:\d{2}:\d{2}[,.]\d{3}|\d{2}:\d{2}\.\d{3})(?:[ \t]+(.+))?")
MARKUP = re.compile(r"<[^<>\n]*>|\{\\[^{}\n]+\}|&(?:#[xX][0-9A-Fa-f]+|#\d+|[A-Za-z][A-Za-z\d]+);")
WORD = r"[^\W_][^\W_]*(?:[\u0300-\u036f]+[^\W_]*)*"
TOKEN = re.compile(
    rf"(?P<non_speech>\[[^\]\n]+\]|\([^()\n]+\)|♪[^♪\n]*♪)"
    rf"|(?P<word>{WORD}(?:[-'’‐‑]{WORD}|(?<=\d)[.,](?=\d){WORD})*)"
    rf"|(?P<punctuation>[^\s])",
    flags=re.UNICODE,
)
SPEAKER = re.compile(r"(?m)^[ \t]*(?:[-–—][ \t]*)?([A-ZÁÉÍÓÚÀÂÊÔÃÕÇ][A-ZÁÉÍÓÚÀÂÊÔÃÕÇ0-9 _.-]{1,35}:)")


@dataclass(frozen=True)
class Cue:
    ordinal: int
    start_ms: int
    end_ms: int
    text: str


@dataclass(frozen=True)
class Token:
    ordinal: int
    start: int
    end: int
    surface: str
    normalized: str
    disposition: str


def milliseconds(timestamp: str, *, vtt: bool) -> int:
    if ("," in timestamp) == vtt or (not vtt and timestamp.count(":") != 2):
        raise ValueError(f"Invalid {'WebVTT' if vtt else 'SRT'} timestamp")
    base, fraction = re.split("[,.]", timestamp)
    parts = [int(value) for value in base.split(":")]
    hours, minutes, seconds = ([0] + parts)[-3:]
    if minutes >= 60 or seconds >= 60:
        raise ValueError("Minutes and seconds must be below 60")
    return ((hours * 60 + minutes) * 60 + seconds) * 1000 + int(fraction)


def parse(data: bytes, encoding: str = "utf-8-sig") -> tuple[str, list[Cue]]:
    text = data.decode(encoding).removeprefix("\ufeff")
    if "\x00" in text:
        raise ValueError("Subtitle contains a NUL character")
    text = text.replace("\r\n", "\n").replace("\r", "\n").strip("\n")
    vtt = bool(re.match(r"^WEBVTT(?:[ \t][^\n]*)?(?:\n|$)", text))
    blocks = re.split(r"\n[ \t]*\n(?:[ \t]*\n)*", text)
    if vtt:
        if "-->" in blocks[0]:
            raise ValueError("WebVTT header needs a blank separator")
        blocks = blocks[1:]
    cues = []
    for block_index, block in enumerate(blocks, 1):
        lines = block.split("\n")
        first = lines[0].strip()
        if not first or (vtt and re.fullmatch(r"(?:NOTE(?:[ \t].*)?|STYLE|REGION)", first)):
            continue
        if not vtt and not first.isdecimal():
            raise ValueError(f"Missing SRT cue number in block {block_index}")
        index = 0 if vtt and "-->" in first else 1
        timing = TIMING.fullmatch(lines[index].strip()) if len(lines) > index else None
        if not timing or len(lines) <= index + 1 or (not vtt and timing[3]):
            raise ValueError(f"Invalid timing or empty text in block {block_index}")
        try:
            start = milliseconds(timing[1], vtt=vtt)
            end = milliseconds(timing[2], vtt=vtt)
        except ValueError as error:
            raise ValueError(f"Invalid timestamp in block {block_index}: {error}") from error
        if end < start:
            raise ValueError(f"Cue end precedes start in block {block_index}")
        cues.append(Cue(len(cues) + 1, start, end, "\n".join(lines[index + 1:])))
    if not cues:
        raise ValueError("Subtitle contains no cues")
    return ("vtt" if vtt else "srt"), cues


def tokenize(cue: Cue) -> list[Token]:
    # Map each rendered character back to an interval in the private cue text.
    visible: list[str] = []
    raw_positions: list[tuple[int, int]] = []
    speaker_tags: list[tuple[int, int, str]] = []
    cursor = 0

    def copy_plain(stop: int) -> None:
        for index in range(cursor, stop):
            visible.append(cue.text[index])
            raw_positions.append((index, index + 1))

    for markup in MARKUP.finditer(cue.text):
        copy_plain(markup.start())
        tag = markup[0]
        if tag.startswith("&"):
            for char in unescape(tag):
                visible.append(char)
                raw_positions.append(markup.span())
        else:
            voice = re.fullmatch(r"<v\s+([^>]+)>", tag, re.IGNORECASE)
            if voice:
                start, end = voice.span(1)
                speaker_tags.append((markup.start() + start, markup.start() + end, "non_speech"))
        cursor = markup.end()
    copy_plain(len(cue.text))

    rendered = "".join(visible)
    labels = SPEAKER.finditer(rendered)
    labels = [match.span(1) for match in labels]
    pieces = speaker_tags[:]

    def append(start: int, end: int, disposition: str) -> None:
        pieces.append((raw_positions[start][0], raw_positions[end - 1][1], disposition))

    cursor = 0
    for start, end in [*labels, (len(rendered), len(rendered))]:
        for match in TOKEN.finditer(rendered, cursor, start):
            disposition = "unresolved" if match.lastgroup == "word" else match.lastgroup
            assert disposition is not None
            append(*match.span(), disposition)
        if end > start:
            append(start, end, "non_speech")
        cursor = end

    tokens = []
    for index, (start, end, disposition) in enumerate(sorted(set(pieces)), 1):
        surface = cue.text[start:end]
        visible_surface = re.sub(r"<[^<>\n]*>|\{\\[^{}\n]+\}", "", surface)
        normalized = unicodedata.normalize("NFC", unescape(visible_surface)).casefold()
        tokens.append(Token(index, start, end, surface, normalized, disposition))
    return tokens


def fingerprint(data: bytes) -> str:
    return sha256(data).hexdigest()


def audit(data: bytes, *, encoding: str) -> tuple[dict, list[tuple[Cue, list[Token]]]]:
    format_name, cues = parse(data, encoding)
    records = [(cue, tokenize(cue)) for cue in cues]
    candidate = sum(token.disposition == "unresolved" for _, tokens in records for token in tokens)
    if not candidate:
        raise ValueError("Subtitle contains no candidate lexical tokens")
    return {
        "sha256": fingerprint(data),
        "bytes": len(data),
        "encoding": encoding,
        "format": format_name,
        "cues": len(cues),
        "first_start_ms": min(cue.start_ms for cue in cues),
        "last_end_ms": max(cue.end_ms for cue in cues),
        "backward_cue_starts": sum(new.start_ms < old.start_ms for old, new in zip(cues, cues[1:])),
        "adjacent_overlaps": sum(new.start_ms < old.end_ms for old, new in zip(cues, cues[1:])),
        "repeated_exact_cues": len(cues) - len({(cue.start_ms, cue.end_ms, cue.text) for cue in cues}),
        "lexical_candidates": candidate,
        "tokens_including_dispositions": sum(len(tokens) for _, tokens in records),
    }, records
