#!/usr/bin/env python3

import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse, urlunparse

try:
    from lxml import html as lxml_html
except Exception:
    lxml_html = None

try:
    import trafilatura
except Exception:
    trafilatura = None

try:
    from readability import Document as ReadabilityDocument
except Exception:
    ReadabilityDocument = None

try:
    from markdownify import markdownify as markdownify_html
except Exception:
    markdownify_html = None

try:
    from playwright.sync_api import sync_playwright
except Exception:
    sync_playwright = None


USER_AGENT = "pi-url-to-markdown/2.0"
HTML_CONTENT_TYPES = {"text/html", "application/xhtml+xml"}
JSON_CONTENT_TYPES = {"application/json", "text/json"}
XML_CONTENT_TYPES = {"application/xml", "text/xml", "application/rss+xml", "application/atom+xml"}
MARKDOWN_CONTENT_TYPES = {
    "text/markdown",
    "text/x-markdown",
    "application/markdown",
    "text/md",
}
NEGATIVE_HINT_RE = re.compile(
    r"(^|[\s_\-])(nav(?:bar|igation)?|footer|sidebar|cookie|consent|banner|modal|popup|dialog|advert|ads?|social|share|newsletter|subscribe|breadcrumb|pagination|pager|comment|related|recommend|promo|marketing|tracking|toolbar|megamenu|menu|legal|gdpr|signin|signup|register)([\s_\-]|$)",
    re.IGNORECASE,
)
POSITIVE_HINT_RE = re.compile(
    r"(^|[\s_\-])(article|content|post|entry|story|main|doc|docs|documentation|page|body|markdown)([\s_\-]|$)",
    re.IGNORECASE,
)
BOILERPLATE_PHRASES = [
    "enable javascript",
    "please enable javascript",
    "cookie",
    "privacy policy",
    "all rights reserved",
    "subscribe",
    "sign in",
    "log in",
    "share this",
    "related articles",
    "table of contents",
    "previous topic",
    "next topic",
    "navigation",
    "this page",
    "report a bug",
    "improve this page",
    "show source",
    "theme auto light dark",
]
JS_SHELL_TOKENS = [
    "__next",
    "__next_data__",
    "data-reactroot",
    "id=\"root\"",
    "id='root'",
    "id=\"app\"",
    "id='app'",
    "__nuxt",
    "ng-version",
    "webpack",
    "vite",
    "hydration",
]


class ExtractionError(RuntimeError):
    pass


@dataclass
class FetchResponse:
    body: bytes
    content_type: str
    charset: str
    final_url: str
    title: str | None = None


@dataclass
class ExtractionCandidate:
    method: str
    markdown: str
    title: str | None
    score: float
    rendered: bool
    final_url: str


class VisibleTextExtractor(HTMLParser):
    BLOCK_TAGS = {
        "article",
        "aside",
        "blockquote",
        "br",
        "div",
        "footer",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hr",
        "li",
        "main",
        "nav",
        "ol",
        "p",
        "pre",
        "section",
        "table",
        "tr",
        "ul",
    }
    IGNORE_TAGS = {"script", "style", "noscript", "svg", "canvas", "template"}

    def __init__(self):
        super().__init__()
        self._ignored_depth = 0
        self._parts: list[str] = []

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in self.IGNORE_TAGS:
            self._ignored_depth += 1
            return
        if self._ignored_depth == 0 and tag in self.BLOCK_TAGS:
            self._parts.append("\n")

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in self.IGNORE_TAGS and self._ignored_depth > 0:
            self._ignored_depth -= 1
            return
        if self._ignored_depth == 0 and tag in self.BLOCK_TAGS:
            self._parts.append("\n")

    def handle_data(self, data):
        if self._ignored_depth > 0:
            return
        text = normalize_space(data)
        if text:
            self._parts.append(text + " ")

    def text(self) -> str:
        combined = "".join(self._parts)
        combined = re.sub(r" *\n *", "\n", combined)
        combined = re.sub(r"\n{3,}", "\n\n", combined)
        return combined.strip()


def normalize_space(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def compact_blank_lines(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip() + "\n"


def cleanup_markdown(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL)
    text = re.sub(r"^<div[^>]*>\s*", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s*</div>\s*$", "", text, flags=re.IGNORECASE)
    text = re.sub(r"^:::.*$", "", text, flags=re.MULTILINE)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return compact_blank_lines(text)


def markdown_to_plain_text(markdown: str) -> str:
    text = markdown
    text = re.sub(r"```+.*?\n", "", text)
    text = text.replace("```", "")
    text = re.sub(r"`([^`]+)`", r"\1", text)
    text = re.sub(r"!\[[^\]]*\]\([^\)]*\)", "", text)
    text = re.sub(r"\[([^\]]+)\]\([^\)]*\)", r"\1", text)
    text = re.sub(r"^#{1,6}\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"^[>*\-+]\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"^\d+\.\s+", "", text, flags=re.MULTILINE)
    text = text.replace("|", " ")
    return normalize_space(text)


def remove_duplicate_leading_title(markdown: str, title: str | None) -> str:
    if not title:
        return markdown

    lines = markdown.strip().splitlines()
    if not lines:
        return markdown

    first_line = lines[0].strip()
    first_heading = None
    if re.match(r"^#{1,6}\s+", first_line):
        first_heading = re.sub(r"^#{1,6}\s+", "", first_line).strip()
    elif len(lines) >= 2 and set(lines[1].strip()) in ({"="}, {"-"}):
        first_heading = first_line
        lines = lines[2:]
        markdown = "\n".join(lines)
        return compact_blank_lines(markdown)

    if first_heading and normalize_space(first_heading).casefold() == normalize_space(title).casefold():
        idx = 1
        while idx < len(lines) and not lines[idx].strip():
            idx += 1
        return compact_blank_lines("\n".join(lines[idx:]))

    return markdown


def score_markdown(markdown: str) -> float:
    plain = markdown_to_plain_text(markdown)
    text_length = len(plain)
    lower = plain.casefold()
    lines = [line.strip() for line in markdown.splitlines() if line.strip()]
    heading_count = sum(1 for line in lines if line.startswith("#"))
    paragraph_count = sum(
        1
        for line in lines
        if len(line) > 60
        and not line.startswith(("#", "- ", "* ", ">", "```", "|"))
        and not re.match(r"^\d+\.\s", line)
    )
    code_block_count = markdown.count("```") // 2
    table_line_count = sum(1 for line in lines if "|" in line and not line.startswith("["))
    link_count = len(re.findall(r"\[[^\]]+\]\([^\)]*\)", markdown))
    short_link_line_count = sum(
        1
        for line in lines
        if "[" in line and "](" in line and len(markdown_to_plain_text(line)) < 90
    )
    html_tag_count = len(re.findall(r"<([a-z][a-z0-9]*)\b", markdown, flags=re.IGNORECASE))
    boilerplate_hits = sum(lower.count(phrase) for phrase in BOILERPLATE_PHRASES)

    score = 0.0
    score += text_length / 10.0
    score += heading_count * 12.0
    score += paragraph_count * 8.0
    score += code_block_count * 28.0
    score += table_line_count * 2.0
    score -= max(link_count - 30, 0) * 0.8
    score -= max(short_link_line_count - 8, 0) * 4.0
    score -= html_tag_count * 8.0
    score -= boilerplate_hits * 18.0

    if link_count > 20 and short_link_line_count > 10:
        score -= 80.0

    if text_length < 250:
        score -= 120.0
    elif text_length < 500:
        score -= 40.0

    if paragraph_count == 0 and code_block_count == 0 and text_length < 900:
        score -= 70.0

    return score


def normalize_url(raw_url: str) -> str:
    url = raw_url.strip()
    if not url:
        raise ExtractionError("URL cannot be empty")

    if "://" not in url:
        url = f"https://{url}"

    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"}:
        raise ExtractionError("Only http and https URLs are supported")
    if not parsed.netloc:
        raise ExtractionError("URL is missing a hostname")

    parsed = parsed._replace(fragment="")
    return urlunparse(parsed)


def fetch(url: str, timeout: int) -> FetchResponse:
    curl = shutil.which("curl")
    if not curl:
        raise ExtractionError("curl is required but was not found in PATH")

    with tempfile.TemporaryDirectory(prefix="url-to-markdown-") as tmpdir:
        headers_path = Path(tmpdir) / "headers.txt"
        body_path = Path(tmpdir) / "body"

        result = subprocess.run(
            [
                curl,
                "--location",
                "--silent",
                "--show-error",
                "--compressed",
                "--fail",
                "--max-time",
                str(timeout),
                "--user-agent",
                USER_AGENT,
                "--header",
                "Accept: text/html,application/xhtml+xml,application/xml,text/markdown,text/plain,application/json;q=0.9,*/*;q=0.8",
                "--dump-header",
                str(headers_path),
                "--output",
                str(body_path),
                "--write-out",
                "%{url_effective}",
                url,
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

        if result.returncode != 0:
            stderr = result.stderr.decode("utf-8", errors="replace").strip()
            raise ExtractionError(stderr or f"curl failed with exit code {result.returncode}")

        body = body_path.read_bytes()
        final_url = result.stdout.decode("utf-8", errors="replace").strip() or url
        raw_headers = headers_path.read_text(encoding="utf-8", errors="replace")
        content_type_header = ""
        for match in re.finditer(r"(?im)^content-type:\s*([^\r\n]+)", raw_headers):
            content_type_header = match.group(1).strip()

        content_type = content_type_header.split(";", 1)[0].strip().lower() or "application/octet-stream"
        charset_match = re.search(r"charset=([^\s;]+)", content_type_header, flags=re.IGNORECASE)
        charset = charset_match.group(1).strip('"\'') if charset_match else "utf-8"

    return FetchResponse(body=body, content_type=content_type, charset=charset, final_url=final_url)


def decode_body(body: bytes, charset: str) -> str:
    try:
        return body.decode(charset, errors="replace")
    except LookupError:
        return body.decode("utf-8", errors="replace")


def extract_title_from_html(html_text: str) -> str | None:
    match = re.search(r"<title[^>]*>(.*?)</title>", html_text, flags=re.IGNORECASE | re.DOTALL)
    if not match:
        return None
    title = html.unescape(match.group(1))
    title = normalize_space(title)
    return title or None


def html_to_visible_text(html_text: str) -> str:
    parser = VisibleTextExtractor()
    parser.feed(html_text)
    return compact_blank_lines(parser.text())


def html_fragment_to_markdown(html_text: str) -> str:
    html_text = sanitize_html_fragment(html_text)
    pandoc = shutil.which("pandoc")
    if pandoc:
        result = subprocess.run(
            [
                pandoc,
                "--from=html",
                "--to=gfm+pipe_tables+task_lists",
                "--wrap=none",
                "--markdown-headings=atx",
            ],
            input=html_text.encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        if result.returncode == 0:
            return cleanup_markdown(result.stdout.decode("utf-8", errors="replace"))

    if markdownify_html is not None:
        try:
            return cleanup_markdown(markdownify_html(html_text, heading_style="ATX"))
        except Exception:
            pass

    return html_to_visible_text(html_text)


def parse_lxml_document(html_text: str):
    if lxml_html is None:
        return None
    try:
        parser = lxml_html.HTMLParser(encoding="utf-8", remove_comments=True)
        return lxml_html.document_fromstring(html_text, parser=parser)
    except Exception:
        return None


def sanitize_html_fragment(html_text: str) -> str:
    if lxml_html is None:
        return html_text

    try:
        fragment = lxml_html.fragment_fromstring(html_text, create_parent="div")
    except Exception:
        root = parse_lxml_document(html_text)
        if root is None:
            return html_text
        body = root.find("body")
        fragment = body if body is not None else root

    for node in list(
        fragment.xpath(
            ".//a[contains(@class, 'headerlink') or contains(translate(@aria-label, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), 'link to this heading') or normalize-space(.)='¶']"
        )
    ):
        remove_node(node)

    for node in fragment.iter():
        if not isinstance(getattr(node, "tag", None), str):
            continue
        tag = node.tag.lower()
        keep: dict[str, str] = {}
        if tag == "a":
            href = node.get("href")
            if href:
                keep["href"] = href
        elif tag == "img":
            src = node.get("src")
            alt = node.get("alt")
            if src:
                keep["src"] = src
            if alt:
                keep["alt"] = alt
        elif tag in {"th", "td"}:
            for attr in ("colspan", "rowspan"):
                value = node.get(attr)
                if value:
                    keep[attr] = value
        node.attrib.clear()
        for key, value in keep.items():
            node.set(key, value)

    for node in list(fragment.xpath(".//span|.//font")):
        if node.getparent() is not None:
            node.drop_tag()

    for node in list(fragment.xpath(".//div|.//section|.//article|.//main")):
        if node.getparent() is not None:
            node.drop_tag()

    return lxml_html.tostring(fragment, encoding="unicode", method="html")


def remove_node(node) -> None:
    parent = node.getparent()
    if parent is not None:
        parent.remove(node)


def node_attr_blob(node) -> str:
    values = [
        node.get("id", ""),
        node.get("class", ""),
        node.get("role", ""),
        node.get("aria-label", ""),
        node.get("data-testid", ""),
    ]
    return " ".join(value for value in values if value)


def node_text_length(node) -> int:
    return len(normalize_space(node.text_content() if hasattr(node, "text_content") else ""))


def link_density(node) -> float:
    total = node_text_length(node)
    if total == 0:
        return 0.0
    link_text = sum(len(normalize_space(link.text_content())) for link in node.xpath(".//a[@href]"))
    return link_text / max(total, 1)


def clean_lxml_document(root) -> None:
    for node in root.xpath("//script|//style|//noscript|//svg|//canvas|//iframe|//template|//form|//button|//input|//select|//textarea"):
        remove_node(node)

    for node in root.xpath(
        "//*[@hidden or translate(@aria-hidden, 'TRUE', 'true') = 'true' or contains(translate(@style, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ ', 'abcdefghijklmnopqrstuvwxyz '), 'display:none') or contains(translate(@style, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ ', 'abcdefghijklmnopqrstuvwxyz '), 'visibility:hidden')]"
    ):
        remove_node(node)

    for node in root.xpath(
        "//nav|//aside|//footer|//*[@role='navigation' or @role='contentinfo' or @role='complementary' or @role='dialog' or @role='alertdialog']"
    ):
        remove_node(node)

    for node in list(root.xpath("//*[@id or @class or @role or @aria-label or @data-testid]")):
        blob = node_attr_blob(node)
        if not blob:
            continue
        if NEGATIVE_HINT_RE.search(blob):
            text_len = node_text_length(node)
            if node.tag in {"main", "article"} and text_len > 1200:
                continue
            if POSITIVE_HINT_RE.search(blob) and text_len > 1200:
                continue
            remove_node(node)

    for node in list(root.xpath("//header|//div|//section|//ul|//ol")):
        text_len = node_text_length(node)
        links = len(node.xpath(".//a[@href]"))
        density = link_density(node)
        if links >= 6 and text_len < 700 and density > 0.55:
            remove_node(node)


def score_content_node(node) -> float:
    text_len = node_text_length(node)
    p_count = len(node.xpath(".//p"))
    li_count = len(node.xpath(".//li"))
    heading_count = len(node.xpath(".//h1|.//h2|.//h3"))
    pre_count = len(node.xpath(".//pre"))
    code_count = len(node.xpath(".//code"))
    table_count = len(node.xpath(".//table"))
    density = link_density(node)
    blob = node_attr_blob(node)

    score = 0.0
    score += min(text_len, 6000) / 12.0
    score += p_count * 18.0
    score += li_count * 4.0
    score += heading_count * 28.0
    score += pre_count * 60.0
    score += code_count * 10.0
    score += table_count * 45.0

    if getattr(node, "tag", "") in {"main", "article"}:
        score += 120.0
    if (node.get("role") or "").lower() == "main":
        score += 120.0
    if POSITIVE_HINT_RE.search(blob):
        score += 80.0
    if NEGATIVE_HINT_RE.search(blob):
        score -= 100.0

    score -= density * 240.0

    if text_len < 200:
        score -= 120.0
    elif text_len < 400:
        score -= 35.0

    if p_count == 0 and pre_count == 0 and table_count == 0 and text_len < 900:
        score -= 70.0

    return score


def choose_main_node(root):
    preferred = root.xpath("//main|//article|//*[@role='main']")
    if preferred:
        preferred = [node for node in preferred if node_text_length(node) >= 120]
        if preferred:
            return max(preferred, key=score_content_node)

    candidates = []
    for node in root.xpath("//section|//div|//body"):
        text_len = node_text_length(node)
        if text_len < 160:
            continue
        interesting = len(node.xpath(".//p|.//pre|.//table|.//h1|.//h2|.//h3|.//li"))
        if interesting == 0 and text_len < 700:
            continue
        candidates.append(node)

    if candidates:
        return max(candidates, key=score_content_node)

    body = root.find("body")
    return body if body is not None else root


def absolutize_links(root, base_url: str) -> None:
    try:
        root.make_links_absolute(base_url, resolve_base_href=True)
    except Exception:
        pass


def absolutize_fragment_links(html_fragment: str, base_url: str) -> str:
    if lxml_html is None:
        return html_fragment
    try:
        fragment = lxml_html.fragment_fromstring(html_fragment, create_parent="div")
        absolutize_links(fragment, base_url)
        return lxml_html.tostring(fragment, encoding="unicode", method="html")
    except Exception:
        return html_fragment


def extract_custom_main_markdown(html_text: str, base_url: str) -> tuple[str, str | None]:
    root = parse_lxml_document(html_text)
    if root is None:
        title = extract_title_from_html(html_text)
        return html_fragment_to_markdown(html_text), title

    absolutize_links(root, base_url)
    clean_lxml_document(root)
    main = choose_main_node(root)
    title = extract_title_from_html(html_text)
    html_fragment = lxml_html.tostring(main, encoding="unicode", method="html")
    markdown = html_fragment_to_markdown(html_fragment)
    return markdown, title


def extract_clean_body_markdown(html_text: str, base_url: str) -> tuple[str, str | None]:
    root = parse_lxml_document(html_text)
    if root is None:
        title = extract_title_from_html(html_text)
        return html_fragment_to_markdown(html_text), title

    absolutize_links(root, base_url)
    clean_lxml_document(root)
    body = root.find("body")
    title = extract_title_from_html(html_text)
    if body is None:
        return html_fragment_to_markdown(html_text), title
    html_fragment = lxml_html.tostring(body, encoding="unicode", method="html")
    markdown = html_fragment_to_markdown(html_fragment)
    return markdown, title


def extract_trafilatura_markdown(html_text: str) -> tuple[str, str | None] | None:
    if trafilatura is None:
        return None
    try:
        markdown = trafilatura.extract(
            html_text,
            output_format="markdown",
            include_links=True,
            include_tables=True,
            include_images=False,
            include_comments=False,
            deduplicate=True,
            favor_precision=True,
        )
    except Exception:
        return None

    if markdown and markdown.strip():
        return markdown, None
    return None


def extract_readability_markdown(html_text: str, base_url: str) -> tuple[str, str | None] | None:
    if ReadabilityDocument is None:
        return None
    try:
        doc = ReadabilityDocument(html_text)
        summary_html = doc.summary(html_partial=True)
        title = doc.short_title() or None
    except Exception:
        return None

    if not summary_html or not summary_html.strip():
        return None

    summary_html = absolutize_fragment_links(summary_html, base_url)
    markdown = html_fragment_to_markdown(summary_html)
    if markdown.strip():
        return markdown, title
    return None


def post_process_markdown(markdown: str, title: str | None) -> str:
    markdown = cleanup_markdown(markdown)
    markdown = remove_duplicate_leading_title(markdown, title)

    lines = markdown.splitlines()
    cleaned_lines = []
    for line in lines:
        stripped = line.strip()
        if stripped and len(stripped) < 120:
            lowered = stripped.casefold()
            if lowered.startswith("skip to "):
                continue
            if lowered in {"menu", "search", "navigation", "open menu", "close menu"}:
                continue
        cleaned_lines.append(line)

    return compact_blank_lines("\n".join(cleaned_lines))


def build_candidate(method: str, markdown: str, title: str | None, rendered: bool, final_url: str) -> ExtractionCandidate | None:
    markdown = post_process_markdown(markdown, title)
    if not markdown.strip():
        return None
    score = score_markdown(markdown)
    if method == "custom-main":
        score += 80.0
    elif method == "clean-body":
        score += 40.0
    elif method in {"trafilatura", "readability"}:
        score += 60.0
    elif method == "full-html":
        score -= 120.0
    return ExtractionCandidate(
        method=method,
        markdown=markdown,
        title=title,
        score=score,
        rendered=rendered,
        final_url=final_url,
    )


def choose_best_html_candidate(html_text: str, base_url: str, title_hint: str | None, rendered: bool) -> ExtractionCandidate:
    candidates: list[ExtractionCandidate] = []

    custom_markdown, custom_title = extract_custom_main_markdown(html_text, base_url)
    candidate = build_candidate("custom-main", custom_markdown, custom_title or title_hint, rendered, base_url)
    if candidate is not None:
        candidates.append(candidate)

    clean_body_markdown, clean_body_title = extract_clean_body_markdown(html_text, base_url)
    candidate = build_candidate("clean-body", clean_body_markdown, clean_body_title or title_hint, rendered, base_url)
    if candidate is not None:
        candidates.append(candidate)

    trafilatura_result = extract_trafilatura_markdown(html_text)
    if trafilatura_result is not None:
        markdown, title = trafilatura_result
        candidate = build_candidate("trafilatura", markdown, title or title_hint, rendered, base_url)
        if candidate is not None:
            candidates.append(candidate)

    readability_result = extract_readability_markdown(html_text, base_url)
    if readability_result is not None:
        markdown, title = readability_result
        candidate = build_candidate("readability", markdown, title or title_hint, rendered, base_url)
        if candidate is not None:
            candidates.append(candidate)

    fallback_candidate = build_candidate(
        "full-html",
        html_fragment_to_markdown(html_text),
        title_hint,
        rendered,
        base_url,
    )
    if fallback_candidate is not None:
        candidates.append(fallback_candidate)

    if not candidates:
        raise ExtractionError("Failed to extract readable content from HTML")

    return max(candidates, key=lambda item: item.score)


def should_render_in_browser(html_text: str, direct_candidate: ExtractionCandidate) -> bool:
    plain = markdown_to_plain_text(direct_candidate.markdown)
    text_length = len(plain)
    lower_html = html_text.casefold()
    visible_text_length = len(markdown_to_plain_text(html_to_visible_text(html_text)))
    js_shell_hits = sum(token in lower_html for token in JS_SHELL_TOKENS)
    script_count = lower_html.count("<script")

    if any(phrase in lower_html for phrase in ("enable javascript", "please enable javascript", "loading...")):
        return True
    if direct_candidate.score < 80:
        return True
    if text_length < 500 and (js_shell_hits > 0 or script_count >= 12):
        return True
    if text_length < 350 and visible_text_length < 700:
        return True
    if js_shell_hits >= 2 and text_length < 1200:
        return True

    return False


def render_in_browser(url: str, timeout: int) -> FetchResponse:
    if os.getenv("KEMIRI_ASSISTANT_BROWSER"):
        script = Path(__file__).resolve().parents[2] / "chrome-cdp/lib/render.mjs"
        try:
            proc = subprocess.run(["node", str(script), url, str(timeout)], capture_output=True,
                                  text=True, timeout=timeout + 5)
            if proc.returncode:
                raise ExtractionError(proc.stderr.strip() or "Browser rendering failed")
            if proc.stderr:
                print(proc.stderr.strip(), file=sys.stderr)
            page = json.loads(proc.stdout)
            return FetchResponse(body=page["html"].encode(), content_type="text/html",
                                 charset="utf-8", final_url=page["url"], title=page["title"])
        except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
            raise ExtractionError(f"Fenced browser rendering failed: {exc}") from exc
    if sync_playwright is None:
        raise ExtractionError("Playwright is not installed")

    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                page = browser.new_page(user_agent=USER_AGENT)
                page.goto(url, wait_until="domcontentloaded", timeout=timeout * 1000)
                try:
                    page.wait_for_load_state("networkidle", timeout=min(timeout * 1000, 15000))
                except Exception:
                    pass
                html_text = page.content()
                title = page.title() or None
                final_url = page.url or url
            finally:
                browser.close()
    except Exception as exc:
        raise ExtractionError(f"Playwright rendering failed: {exc}") from exc

    return FetchResponse(
        body=html_text.encode("utf-8"),
        content_type="text/html",
        charset="utf-8",
        final_url=final_url,
        title=title,
    )


def wrap_with_metadata(
    title: str,
    source_url: str,
    content_type: str,
    body: str,
    extraction_method: str | None = None,
    rendered: bool = False,
) -> str:
    retrieved_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    parts = [
        f"# {title}",
        "",
        f"- Source URL: {source_url}",
        f"- Retrieved At: {retrieved_at}",
        f"- Content Type: {content_type}",
    ]

    if extraction_method:
        parts.append(f"- Extraction Method: {extraction_method}")
    parts.append(f"- Rendered With {'Chrome' if os.getenv('KEMIRI_ASSISTANT_BROWSER') else 'Playwright'}: {'yes' if rendered else 'no'}")
    parts.extend([
        "",
        "## Content",
        "",
        body.strip(),
        "",
    ])
    return "\n".join(parts)


def convert_html_response(response: FetchResponse, render_mode: str, timeout: int) -> str:
    html_text = decode_body(response.body, response.charset)
    title_hint = response.title or extract_title_from_html(html_text) or "Fetched page"
    best_candidate = choose_best_html_candidate(html_text, response.final_url, title_hint, rendered=False)

    if render_mode == "always":
        rendered_response = render_in_browser(response.final_url, timeout)
        rendered_html = decode_body(rendered_response.body, rendered_response.charset)
        rendered_title = rendered_response.title or extract_title_from_html(rendered_html) or title_hint
        best_candidate = choose_best_html_candidate(rendered_html, rendered_response.final_url, rendered_title, rendered=True)
    elif render_mode == "auto" and should_render_in_browser(html_text, best_candidate):
        try:
            rendered_response = render_in_browser(response.final_url, timeout)
            rendered_html = decode_body(rendered_response.body, rendered_response.charset)
            rendered_title = rendered_response.title or extract_title_from_html(rendered_html) or title_hint
            rendered_candidate = choose_best_html_candidate(rendered_html, rendered_response.final_url, rendered_title, rendered=True)
            if rendered_candidate.score > best_candidate.score:
                best_candidate = rendered_candidate
        except ExtractionError as exc:
            print(f"Using direct extraction: {exc}", file=sys.stderr)

    title = best_candidate.title or title_hint
    return wrap_with_metadata(
        title=title,
        source_url=best_candidate.final_url,
        content_type=response.content_type,
        body=best_candidate.markdown,
        extraction_method=best_candidate.method,
        rendered=best_candidate.rendered,
    )


def convert_non_html_response(response: FetchResponse) -> str:
    text = decode_body(response.body, response.charset)

    if response.content_type in MARKDOWN_CONTENT_TYPES:
        return wrap_with_metadata("Fetched Markdown", response.final_url, response.content_type, compact_blank_lines(text))

    if response.content_type in JSON_CONTENT_TYPES:
        body = f"```json\n{text.strip()}\n```"
        return wrap_with_metadata("Fetched JSON", response.final_url, response.content_type, body)

    if response.content_type in XML_CONTENT_TYPES:
        body = f"```xml\n{text.strip()}\n```"
        return wrap_with_metadata("Fetched XML", response.final_url, response.content_type, body)

    if response.content_type.startswith("text/"):
        return wrap_with_metadata("Fetched Text", response.final_url, response.content_type, compact_blank_lines(text))

    raise ExtractionError(f"Unsupported content type: {response.content_type}")


def extract_url_content(url: str, timeout: int, render_mode: str) -> str:
    response = fetch(url, timeout)
    if response.content_type in HTML_CONTENT_TYPES:
        return convert_html_response(response, render_mode, timeout)
    return convert_non_html_response(response)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Fetch a URL and emit agent-friendly Markdown")
    parser.add_argument("url", help="The URL to fetch")
    parser.add_argument("-o", "--output", help="Write Markdown to this file instead of stdout")
    parser.add_argument("--timeout", type=int, default=45, help="Request timeout in seconds (default: 45)")
    parser.add_argument(
        "--render",
        choices=("auto", "never", "always"),
        default="auto",
        help="Use browser rendering automatically only when needed, never, or always (default: auto)",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()

    try:
        normalized_url = normalize_url(args.url)
        markdown = extract_url_content(normalized_url, args.timeout, args.render)
    except ExtractionError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    except TimeoutError:
        print("error: request timed out", file=sys.stderr)
        return 1
    except OSError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    if args.output:
        output_path = Path(os.path.expanduser(args.output)).resolve()
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(markdown, encoding="utf-8")
        print(str(output_path))
    else:
        sys.stdout.write(markdown)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
