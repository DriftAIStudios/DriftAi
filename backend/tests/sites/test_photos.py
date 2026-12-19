"""A draft's own photos: what an upload must be, who can see it, where a page may show it and what the page then contains.

The pictures used here are synthetic (see photos/README.md). The model never receives a picture, only its owner's description.
"""

import base64
import copy
import hashlib
import json
import re
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from sites import document as D
from sites import photos as P
from sites.checks import ArtifactError, check_artifact
from sites.context import SYSTEM, build_context, estimate_tokens
from sites.contracts import parse_turn
from sites.renderer import render
from sites.repository import render_migration

from conftest import ORIGIN, Harness

ROOT = Path(__file__).resolve().parents[3]
PHOTOS = Path(__file__).resolve().parent / "photos"
SCHEMA = json.loads((ROOT / "contracts" / "BuilderTurn.schema.json").read_text())
LOAF, SHOP, TABLE = ((PHOTOS / n).read_bytes() for n in ("loaf-portrait.jpg", "shopfront-landscape.jpg", "table-square.jpg"))
SECRET = b"GPS 51.5007N 0.1246W taken by a private person"
PLAIN = "Design a website for a traveling telescope repair workshop."


def seg(marker: int, body: bytes) -> bytes:
    return b"\xff" + bytes([marker]) + (len(body) + 2).to_bytes(2, "big") + body


def with_metadata(jpeg: bytes) -> bytes:
    """The same picture as a phone would save it: camera data, an editor's block, a comment, and bytes after the end."""
    return (jpeg[:2] + seg(0xE1, b"Exif\x00\x00" + SECRET) + seg(0xE1, b"http://ns.adobe.com/xap/1.0/\x00" + SECRET) + seg(0xED, b"Photoshop 3.0\x00" + SECRET)
            + seg(0xFE, SECRET) + jpeg[2:] + b"APPENDED" + SECRET)


def variant(jpeg: bytes, n: int) -> bytes:
    """A different file showing the same picture: the print density in the header changes, nothing else."""
    i = jpeg.find(b"JFIF\x00")
    assert i > 0
    return jpeg[:i + 8] + n.to_bytes(2, "big") + jpeg[i + 10:]


def upload(c, raw: bytes = LOAF, description: str = "A round loaf on a wooden board", **kw):
    return c.post(f"/projects/{c.project}/photos", {"description": description, "data": base64.b64encode(raw).decode()}, **kw)


def page(c, version=None) -> str:
    return c.artifact(version).content.decode("utf-8")


def site(**hero):
    return {"schemaVersion": 1, "name": "Saltmarsh Bakehouse", "theme": {"palette": "sand", "display": "serif", "density": "regular", "corners": "soft"},
            "pages": [{"id": "home", "label": "Main", "title": "Saltmarsh Bakehouse", "description": "Bread in the morning.", "sections": [
                {"id": "intro", "kind": "hero", "layout": "split", "art": "sunrise", "heading": "Out of the oven early.", "body": "Bread first.",
                 "link": {"label": "See the bread", "target": "about"}, **hero},
                {"id": "about", "kind": "text", "layout": "wide", "heading": "About the bakehouse", "body": "A small bakery by the marsh."},
                {"id": "work", "kind": "gallery", "heading": "From the oven", "items": [
                    {"id": "g1", "art": "cup", "caption": "The morning bake"}, {"id": "g2", "art": "leaf", "caption": "The shop"}]}]}]}


def given(*ids: str) -> dict:
    """What the renderer is handed for each photo id."""
    bodies = {"photo_1": P.clean_jpeg(LOAF), "photo_2": P.clean_jpeg(SHOP), "photo_3": P.clean_jpeg(TABLE)}
    return {i: {"body": bodies[i][0], "alt": f"Picture {i[-1]} of the bakery", "width": bodies[i][1], "height": bodies[i][2]} for i in ids}


# ───────── what an upload must be ─────────

def test_cleaning_keeps_the_picture_and_drops_everything_else():
    clean, width, height = P.clean_jpeg(LOAF)
    assert (width, height) == (640, 800) and clean[:2] == b"\xff\xd8" and clean[-2:] == b"\xff\xd9"
    dirty = with_metadata(LOAF)
    assert SECRET in dirty
    again, w2, h2 = P.clean_jpeg(dirty)
    assert again == clean and (w2, h2) == (width, height)          # the metadata made no difference to what is stored
    assert SECRET not in again and b"Exif" not in again and b"Photoshop" not in again and b"APPENDED" not in again
    assert P.clean_jpeg(clean)[0] == clean                           # cleaning a clean file changes nothing


def test_a_cleaned_picture_still_opens_as_the_same_image():
    image = pytest.importorskip("PIL.Image")
    import io
    for raw, size in ((LOAF, (640, 800)), (SHOP, (960, 640)), (TABLE, (720, 720))):
        clean = P.clean_jpeg(with_metadata(raw))[0]
        before, after = image.open(io.BytesIO(raw)), image.open(io.BytesIO(clean))
        after.load()
        assert after.size == size and after.format == "JPEG" and not after.getexif()
        assert before.convert("RGB").tobytes() == after.convert("RGB").tobytes()   # pixel for pixel


def test_progressive_pictures_are_accepted_and_report_their_shape():
    _, width, height = P.clean_jpeg(SHOP)
    assert (width, height) == (960, 640) and P.shape(width, height) == "landscape"
    assert P.shape(640, 800) == "portrait" and P.shape(720, 720) == "square"


@pytest.mark.parametrize("raw, code", [
    ((PHOTOS / "not-a-jpeg.png").read_bytes(), "photo_unreadable"),
    (b"", "photo_unreadable"),
    (b"\xff\xd8\xff\xd9", "photo_unreadable"),                          # a start and an end with no picture between
    (LOAF[:len(LOAF) // 2], "photo_unreadable"),                         # cut off part way
    (b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", "photo_unreadable"),
    (b"\xff\xd8" + b"<script>alert(1)</script>" + LOAF[2:], "photo_unreadable"),
    (LOAF[:2] + seg(0xC8, b"\x00" * 9) + LOAF[2:], "photo_unreadable"),  # a kind of JPEG that is not a plain picture
    ((PHOTOS / "too-small.jpg").read_bytes(), "photo_dimensions"),
    (LOAF[:-2] + b"\x00" * (P.MAX_PHOTO_BYTES + 10) + b"\xff\xd9", "photo_too_large"),
])
def test_anything_that_is_not_a_plain_photo_is_refused(raw, code):
    with pytest.raises(P.PhotoError) as err:
        P.clean_jpeg(raw)
    assert err.value.code == code


def test_a_picture_claiming_a_huge_size_is_refused_without_being_decoded():
    i = LOAF.find(b"\xff\xc0")
    forged = LOAF[:i + 5] + (60000).to_bytes(2, "big") + (60000).to_bytes(2, "big") + LOAF[i + 9:]
    with pytest.raises(P.PhotoError) as err:
        P.clean_jpeg(forged)
    assert err.value.code == "photo_dimensions"


def test_upload_text_must_be_plain_base64():
    for bad in ("data:image/jpeg;base64,AAAA", "AAAA\nAAAA", "not base64 !!", "AAA"):
        with pytest.raises(P.PhotoError):
            P.decode_upload(bad)
    assert P.decode_upload(base64.b64encode(LOAF).decode()) == LOAF


def test_a_stored_page_keeps_one_marker_per_photo_and_comes_back_exactly():
    photos = given("photo_1", "photo_2")
    doc = D.validate_document(site(photo="photo_1"))
    doc["pages"][0]["sections"][2]["items"][0]["photo"] = "photo_2"
    doc["pages"][0]["sections"][2]["items"][1]["photo"] = "photo_1"       # the same photo twice
    whole = render(doc, photos)
    bodies = {k: v["body"] for k, v in photos.items()}
    packed = P.pack(whole, bodies)
    assert len(packed) < 40_000 < len(whole) and P.marked(packed) == ["photo_1", "photo_2"]
    assert P.unpack(packed, bodies) == whole
    assert P.unpack(packed, {"photo_1": bodies["photo_1"]}) != whole      # a missing photo cannot pass the hash check
    assert P.pack(render(D.validate_document(site())), {}) == render(D.validate_document(site()))


# ───────── the upload route ─────────

def test_upload_list_and_read_back(h):
    c = h.client()
    c.new_project()
    assert c.get("/capabilities").json()["photos"] == {"available": True, "perProject": 8, "maxBytes": 409600, "minSide": 32, "maxSide": 4096,
                                                        "descriptionChars": 120, "format": "image/jpeg"}
    r = upload(c, with_metadata(LOAF), "  A round loaf   on a wooden board ")
    assert r.status_code == 201, r.text
    photo = r.json()["photo"]
    clean = P.clean_jpeg(LOAF)[0]
    assert photo == {"photoId": "photo_1", "description": "A round loaf on a wooden board", "width": 640, "height": 800, "bytes": len(clean),
                     "shape": "portrait", "onPage": False, "sha256": hashlib.sha256(clean).hexdigest(), "createdAt": photo["createdAt"]}
    listed = c.get(f"/projects/{c.project}/photos").json()
    assert listed == {"photos": [photo], "limit": 8}
    got = c.get(f"/projects/{c.project}/photos/photo_1")
    assert got.status_code == 200 and got.content == clean and SECRET not in got.content
    assert got.headers["content-type"] == "application/octet-stream" and got.headers["content-disposition"] == 'attachment; filename="photo_1.jpg"'
    assert got.headers["x-content-type-options"] == "nosniff" and got.headers["cache-control"] == "private, no-store"
    assert got.headers["content-security-policy"] == "default-src 'none'; sandbox" and got.headers["x-photo-sha256"] == photo["sha256"]


def test_a_photo_belongs_to_its_project_and_its_owner(h):
    a, b = h.client("owner-a"), h.client("owner-b")
    a.new_project()
    b.new_project()
    assert upload(a).status_code == 201
    for path in (f"/projects/{a.project}/photos", f"/projects/{a.project}/photos/photo_1"):
        assert b.get(path).status_code == 404
        assert h.client(None).get(path).status_code == 401
    b.session()
    assert b.post(f"/projects/{a.project}/photos/photo_1/remove").status_code == 404
    assert upload(b, SHOP, "Mine").status_code == 201 and b.post(f"/projects/{a.project}/photos", {"description": "x", "data": base64.b64encode(SHOP).decode()}).status_code == 404
    assert b.get(f"/projects/{b.project}/photos/photo_1").content == P.clean_jpeg(SHOP)[0]      # ids are per project
    assert [p["photoId"] for p in a.get(f"/projects/{a.project}/photos").json()["photos"]] == ["photo_1"]
    for bad in ("photo_0", "photo_100", "..%2Fphoto_1", "PHOTO_1", "photo_1.jpg"):
        assert a.get(f"/projects/{a.project}/photos/{bad}").status_code == 404


def test_upload_is_a_guarded_write(h):
    c = h.client()
    c.new_project()
    url, body = f"/api/sites/v1/projects/{c.project}/photos", {"description": "Loaf", "data": base64.b64encode(LOAF).decode()}
    assert c.http.post(url, json=body, headers={"Idempotency-Key": h.key(), "X-Drift-CSRF": c.csrf}).json()["error"]["code"] == "origin_denied"
    assert c.http.post(url, json=body, headers={"Origin": "https://evil.example", "Idempotency-Key": h.key(), "X-Drift-CSRF": c.csrf}).status_code == 403
    assert c.http.post(url, json=body, headers={"Origin": ORIGIN, "Idempotency-Key": h.key()}).json()["error"]["code"] == "csrf_invalid"
    assert c.http.post(url, json=body, headers={"Origin": ORIGIN, "X-Drift-CSRF": c.csrf}).json()["error"]["code"] == "idempotency_key_required"
    assert c.http.post(url, content=json.dumps(body), headers={**c.headers(), "Content-Type": "multipart/form-data"}).status_code == 415
    assert c.get(f"/projects/{c.project}/photos").json()["photos"] == []


@pytest.mark.parametrize("body, status, code", [
    ({"description": "Loaf", "data": base64.b64encode((PHOTOS / "not-a-jpeg.png").read_bytes()).decode()}, 422, "photo_unreadable"),
    ({"description": "Loaf", "data": base64.b64encode((PHOTOS / "too-small.jpg").read_bytes()).decode()}, 422, "photo_dimensions"),
    ({"description": "Loaf", "data": "data:image/jpeg;base64," + base64.b64encode(LOAF).decode()}, 422, "invalid_request"),
    ({"description": "", "data": base64.b64encode(LOAF).decode()}, 422, "invalid_request"),
    ({"description": "   ", "data": base64.b64encode(LOAF).decode()}, 422, "invalid_request"),
    ({"description": "x" * 121, "data": base64.b64encode(LOAF).decode()}, 422, "invalid_request"),
    ({"description": "Loaf\u202eevil", "data": base64.b64encode(LOAF).decode()}, 422, "invalid_request"),
    ({"description": "Loaf\nsecond line", "data": base64.b64encode(LOAF).decode()}, 422, "invalid_request"),
    ({"description": "Loaf", "data": base64.b64encode(LOAF).decode(), "url": "https://example.com/a.jpg"}, 422, "invalid_request"),
    ({"description": "Loaf"}, 422, "invalid_request"),
])
def test_bad_uploads_are_refused_and_nothing_is_stored(h, body, status, code):
    c = h.client()
    c.new_project()
    r = c.post(f"/projects/{c.project}/photos", body)
    assert (r.status_code, r.json()["error"]["code"]) == (status, code), r.text
    assert c.get(f"/projects/{c.project}/photos").json()["photos"] == []


def test_only_the_upload_route_takes_a_large_body(h):
    c = h.client()
    c.new_project()
    big = base64.b64encode(LOAF[:-2] + b"\x00" * 600_000 + b"\xff\xd9").decode()
    assert c.post(f"/projects/{c.project}/photos", {"description": "Loaf", "data": big}).status_code == 413
    assert c.post("/projects", {"consentVersion": "2026-12", "displayName": "x" * 40_000}).status_code == 413
    assert c.say("x" * 40_000).status_code == 413
    assert upload(c).status_code == 201           # a normal photo is far over the 32 KB that every other route allows
    assert len(base64.b64encode(LOAF)) < 32 * 1024 < len(base64.b64encode(SHOP + TABLE + LOAF))


def test_limits_duplicates_and_retries(h):
    c = h.client()
    c.new_project()
    key = h.key()
    first = upload(c, key=key)
    again = upload(c, key=key)                                      # the same request sent twice stores one photo
    assert first.status_code == again.status_code == 201 and first.json() == again.json()
    assert upload(c, SHOP, "Other words", key=key).json()["error"]["code"] == "idempotency_mismatch"
    assert upload(c, with_metadata(LOAF), "The same picture again").json()["error"]["code"] == "photo_duplicate"
    for n in range(2, P.MAX_PHOTOS + 1):
        assert upload(c, variant(LOAF, n), f"Loaf {n}").json()["photo"]["photoId"] == f"photo_{n}"
    full = upload(c, SHOP, "One too many")
    assert full.status_code == 409 and full.json()["error"]["code"] == "photo_limit"
    assert len(c.get(f"/projects/{c.project}/photos").json()["photos"]) == P.MAX_PHOTOS
    assert c.post(f"/projects/{c.project}/photos/photo_3/remove").json() == {"photoId": "photo_3", "removed": True, "keptInEarlierVersions": False}
    assert upload(c, SHOP, "Fits now").json()["photo"]["photoId"] == "photo_3"     # an id nothing ever showed is free again


# ───────── photos on the page ─────────

def test_a_first_draft_opens_with_the_users_photo(h):
    c = h.client()
    c.new_project()
    upload(c, with_metadata(LOAF), 'The van & its "big" telescope <outside>')
    status = c.turn(PLAIN)
    assert status["state"] == "ready", status
    v = c.version()
    assert v["document"]["pages"][0]["sections"][0]["photo"] == "photo_1" and D.photo_ids(v["document"]) == ["photo_1"]
    art = c.artifact()
    html = art.content.decode("utf-8")
    clean = P.clean_jpeg(LOAF)[0]
    assert hashlib.sha256(art.content).hexdigest() == art.headers["x-artifact-sha256"] == v["artifact"]["sha256"] and v["artifact"]["bytes"] == len(art.content)
    assert html.count("<img ") == 1
    assert f'<img src="{P.data_uri(clean)}" alt="The van &amp; its &quot;big&quot; telescope &lt;outside&gt;" width="640" height="800">' in html
    policy = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', html).group(1)
    assert policy.endswith("; img-src data:") and "http" not in policy and "script" not in html.lower().replace("description", "")
    assert SECRET.decode() not in html and base64.b64encode(SECRET).decode() not in html
    assert c.artifact(kind="export").content == art.content                            # the download is the previewed page, photo included
    assert c.get(f"/projects/{c.project}/photos").json()["photos"][0]["onPage"] is True
    # The photo is stored once. The saved page holds a marker, and reading it back restores and re-verifies the bytes.
    with h.store.tx(write=False) as tx:
        row = tx.one("SELECT a.body, a.byte_count FROM site_artifacts a JOIN site_versions v ON v.artifact_id=a.artifact_id WHERE v.version_id=?", (c.head,))
    stored = bytes(row["body"])
    assert row["byte_count"] == len(art.content) and len(stored) < len(art.content) - len(clean) and b"~photo_1~" in stored


def test_pages_without_photos_are_unchanged(h):
    c = h.client()
    c.new_project()
    c.turn(PLAIN)
    html = page(c)
    assert "<img" not in html and "img-src" not in html and D.photo_slots(c.version()["document"]) == [] and '"photo"' not in json.dumps(c.version()["document"])
    with h.store.tx(write=False) as tx:
        row = tx.one("SELECT a.body FROM site_artifacts a JOIN site_versions v ON v.artifact_id=a.artifact_id WHERE v.version_id=?", (c.head,))
    assert bytes(row["body"]) == html.encode("utf-8")


def test_placing_moving_and_taking_off_a_photo_by_message(h):
    c = h.client()
    c.new_project()
    c.turn(PLAIN)
    nothing = c.turn("Put my photo at the top.")
    assert nothing["state"] == "answered" and "Photos" in nothing["reply"] and nothing["revision"] == 1
    upload(c, LOAF, "The van outside a customer's house")
    upload(c, SHOP, "3 telescopes on the bench")
    placed = c.turn("Put my photo at the top.")
    assert placed["state"] == "ready" and placed["reply"] == "I put your photo on the top of the page. Everything else is unchanged."
    v2 = c.version()
    assert v2["diff"] == [{"path": "intro.photo", "change": "changed", "group": "art", "to": "photo_1"}]
    assert v2["document"]["pages"][0]["sections"][0]["art"] == c.version(v2["parent"])["document"]["pages"][0]["sections"][0]["art"]   # the artwork is kept underneath
    gallery = c.turn("Add a gallery of my photos.")
    assert gallery["state"] == "ready", gallery
    doc = c.version()["document"]
    items = next(s for s in doc["pages"][0]["sections"] if s["id"] == "photo_gallery")["items"]
    # A figure in a caption is allowed because the user typed it when describing the photo.
    assert [(i["photo"], i["caption"]) for i in items] == [("photo_1", "The van outside a customer's house"), ("photo_2", "3 telescopes on the bench")]
    html = page(c)
    assert html.count("<img ") == 3 and html.count(P.data_uri(P.clean_jpeg(LOAF)[0])) == 2 and 'alt="3 telescopes on the bench"' in html
    assert {p["photoId"]: p["onPage"] for p in c.get(f"/projects/{c.project}/photos").json()["photos"]} == {"photo_1": True, "photo_2": True}
    off = c.turn("Take the photo off the top.")
    assert off["reply"] == "I took the photo off the top of the page. Everything else is unchanged."
    assert "photo" not in c.version()["document"]["pages"][0]["sections"][0] and page(c).count("<img ") == 2
    assert page(c, v2["versionId"]).count("<img ") == 1                                   # an earlier version still shows what it showed


def test_a_page_cannot_show_a_photo_the_draft_does_not_have(h):
    c = h.client()
    c.new_project()
    c.turn(PLAIN)
    upload(c)
    failed = c.turn("Put my photo at the top. [fixture:photo]")
    assert failed["state"] == "failed" and failed["error"]["code"] == "unknown_photo" and failed["revision"] == 1
    assert "photo that is not in this draft" in failed["reply"] and "<img" not in page(c)
    other = h.client("owner-b")
    other.new_project()
    other.turn(PLAIN)                                                # someone else's draft has no photo_1, whatever the first draft holds
    assert other.turn("Put my photo at the top.")["state"] == "answered"


def test_removing_a_photo(h):
    c = h.client()
    c.new_project()
    upload(c, LOAF, "The van")
    upload(c, SHOP, "The bench")
    c.turn(PLAIN)                                                    # the first photo is on the page
    v1 = c.head
    busy = c.post(f"/projects/{c.project}/photos/photo_1/remove")
    assert busy.status_code == 409 and busy.json()["error"]["code"] == "photo_in_use"
    spare = c.post(f"/projects/{c.project}/photos/photo_2/remove")   # never shown anywhere: erased outright
    assert spare.json()["keptInEarlierVersions"] is False
    with h.store.tx(write=False) as tx:
        assert [r["photo_id"] for r in tx.q("SELECT photo_id FROM site_photos WHERE project_id=?", (c.project,))] == ["photo_1"]
    c.turn("Take the photo off the top.")
    gone = c.post(f"/projects/{c.project}/photos/photo_1/remove")
    assert gone.status_code == 200 and gone.json() == {"photoId": "photo_1", "removed": True, "keptInEarlierVersions": True}
    assert c.get(f"/projects/{c.project}/photos").json()["photos"] == [] and c.get(f"/projects/{c.project}/photos/photo_1").status_code == 404
    assert c.post(f"/projects/{c.project}/photos/photo_1/remove").status_code == 404
    assert c.turn("Put my photo at the top.")["state"] == "answered"                   # it is no longer offered
    old = c.artifact(v1)
    assert old.status_code == 200 and hashlib.sha256(old.content).hexdigest() == old.headers["x-artifact-sha256"] and b"<img " in old.content
    # Going back to the earlier version brings its photo with it, and that version can still be edited.
    r = c.post(f"/projects/{c.project}/restore", {"targetVersion": v1, "expectedHead": c.head, "expectedRevision": c.revision})
    assert r.status_code == 201, r.text
    c.head, c.revision = r.json()["headVersion"], r.json()["revision"]
    assert c.artifact().content == old.content
    edited = c.edit("intro", "heading", "Telescopes, fixed at your door")
    h.drain()
    c.head = c.job(edited.json()["jobId"]).json()["headVersion"]
    assert "Telescopes, fixed at your door" in page(c) and page(c).count("<img ") == 1


def test_deleting_a_draft_deletes_its_photos(h):
    c = h.client()
    c.new_project()
    upload(c)
    c.turn(PLAIN)
    assert c.http.request("DELETE", f"/api/sites/v1/projects/{c.project}", json={"confirm": "delete", "expectedRevision": c.revision}, headers=c.headers()).status_code == 202
    assert c.get(f"/projects/{c.project}/photos").status_code == 404
    h.clock.advance(8 * 86400)
    assert h.service.purge_expired() == 1
    with h.store.tx(write=False) as tx:
        assert tx.q("SELECT photo_id FROM site_photos") == [] and tx.q("SELECT artifact_id FROM site_artifacts") == []


def test_a_photo_removed_mid_job_fails_the_job_and_changes_nothing(h):
    c = h.client()
    c.new_project()
    c.turn(PLAIN)
    upload(c)
    accepted = c.say("Put my photo at the top.")
    assert c.post(f"/projects/{c.project}/photos/photo_1/remove").status_code == 200      # before the worker gets to it
    h.drain()
    status = c.job(accepted.json()["jobId"]).json()
    assert status["state"] in ("answered", "failed") and status["revision"] == 1 and "<img" not in page(c)


def test_the_builder_works_without_the_photo_table(tmp_path, monkeypatch):
    monkeypatch.setattr("sites.repository.MIGRATION_FILES", ("0001_site_schema.sql.tmpl",))
    h = Harness(tmp_path)
    assert h.store.schema_version() == 1
    c = h.client()
    c.new_project()
    caps = c.get("/capabilities").json()
    assert caps["enabled"] is True and caps["photos"]["available"] is False
    for r in (c.get(f"/projects/{c.project}/photos"), upload(c), c.get(f"/projects/{c.project}/photos/photo_1"), c.post(f"/projects/{c.project}/photos/photo_1/remove")):
        assert r.status_code == 503 and r.json()["error"]["code"] == "photos_unavailable"
    assert c.turn(PLAIN)["state"] == "ready" and "<img" not in page(c)
    assert c.turn("Put my photo at the top.")["state"] == "answered"
    h.clock.advance(40 * 86400)
    assert h.service.purge_expired() == 1


def test_the_second_schema_file_only_adds_the_photo_table():
    for engine in ("postgres", "sqlite"):
        sql = render_migration(engine, "0002_site_photos.sql.tmpl")
        statements = [s.strip() for s in re.sub(r"--[^\n]*", "", sql).split(";") if s.strip()]
        allowed = ("CREATE TABLE site_photos", "INSERT INTO site_schema_version", "SET search_path TO site")
        assert all(s.startswith(allowed) for s in statements) and len(statements) == (3 if engine == "postgres" else 2)
        assert not re.search(r"\b(DROP|ALTER|UPDATE|DELETE|TRUNCATE)\b", sql, re.I) and "{{" not in sql


def test_an_unknown_version_or_job_is_not_found(h):
    c = h.client()
    c.new_project()
    c.turn(PLAIN)
    for path in (f"/projects/{c.project}/versions/v_missing", f"/projects/{c.project}/versions/v_missing/artifact", f"/projects/{c.project}/jobs/j_missing"):
        assert c.get(path).status_code == 404, path


# ───────── what the model is told ─────────

def loaded(photos, document=None):
    return {"document": document, "constraints": [], "sources": [], "recent": [], "pending": None, "photos": photos,
            "message": {"id": "m1", "text": "Design a site for a bakery.", "selected": None}}


def test_the_model_gets_descriptions_and_never_pictures():
    photos = [{"id": "photo_1", "alt": "A round loaf", "width": 640, "height": 800, "active": True},
              {"id": "photo_2", "alt": "Removed earlier", "width": 960, "height": 640, "active": False}]
    context = build_context(loaded(photos), max_tokens=12000)
    payload = json.loads(context.user.split("\n", 1)[1])
    assert payload["photos"] == [{"id": "photo_1", "description": "A round loaf", "shape": "portrait"}]
    assert "base64" not in context.user and "data:" not in context.user and "/9j/" not in context.user
    assert build_context(loaded([]), max_tokens=12000).user.count('"photos": []') == 1
    assert "setPhoto" in SYSTEM and "You cannot see them" in SYSTEM and estimate_tokens(SYSTEM) < 2000


def test_the_turn_contract_takes_photo_ids_and_nothing_else():
    validator = Draft202012Validator(SCHEMA)
    turn = {"kind": "create", "assumptions": [], "document": site(photo="photo_1")}
    turn["document"]["pages"][0]["sections"][1]["photo"] = "photo_2"
    turn["document"]["pages"][0]["sections"][2]["items"][0]["photo"] = "photo_12"
    validator.validate(turn)
    assert D.photo_ids(D.validate_document(parse_turn(turn).model_dump()["document"])) == ["photo_1", "photo_2", "photo_12"]
    edit = {"kind": "edit", "assumptions": [], "operations": [{"op": "setPhoto", "target": "intro", "photo": "none"}]}
    validator.validate(edit)
    parse_turn(edit)
    for bad in ("https://example.com/a.jpg", "data:image/jpeg;base64,AAAA", "photo_0", "photo_100", "photo_1 ", "../photo_1", "javascript:alert(1)", "", "PHOTO_1"):
        for candidate in ({"kind": "create", "assumptions": [], "document": site(photo=bad)},
                          {"kind": "edit", "assumptions": [], "operations": [{"op": "setPhoto", "target": "intro", "photo": bad}]}):
            assert not validator.is_valid(candidate), bad
            with pytest.raises(Exception):
                parse_turn(candidate)
    extra = copy.deepcopy(turn)
    extra["document"]["pages"][0]["sections"][0]["src"] = "https://example.com/a.jpg"
    assert not validator.is_valid(extra)


def test_photo_edits_follow_the_page_rules():
    doc = D.validate_document(site())
    assert "photo" not in json.dumps(doc) and D.photo_ids(doc) == [] and D.photo_slots(doc) == []
    after = D.apply_operations(doc, [{"op": "setPhoto", "target": "intro", "photo": "photo_1"}, {"op": "setPhoto", "target": "about", "photo": "photo_2"},
                                     {"op": "setPhoto", "target": "g2", "photo": "photo_1"}])
    assert D.photo_slots(after) == [("intro", "photo_1"), ("about", "photo_2"), ("g2", "photo_1")] and D.photo_ids(after) == ["photo_1", "photo_2"]
    assert [c["path"] for c in D.diff(doc, after)] == ["about.photo", "g2.photo", "intro.photo"]
    assert D.scope_violations("Change only the photo at the top", D.diff(doc, after), after) == []
    assert D.scope_violations("Change only the headline", D.diff(doc, after), after) == ["about.photo", "g2.photo", "intro.photo"]
    back = D.apply_operations(after, [{"op": "setPhoto", "target": t, "photo": "none"} for t in ("intro", "about", "g2")])
    assert back == doc
    for target in ("work", "home", "missing"):                           # a gallery itself, a page and nothing at all
        with pytest.raises(D.DocumentError) as err:
            D.apply_operations(doc, [{"op": "setPhoto", "target": target, "photo": "photo_1"}])
        assert err.value.code == "unknown_target"


# ───────── the page and its check ─────────

@pytest.mark.parametrize("layout", ["split", "centered", "editorial"])
def test_every_layout_shows_a_photo_and_passes_the_page_check(layout):
    doc = site(photo="photo_1")
    doc["pages"][0]["sections"][0]["layout"] = layout
    doc["pages"][0]["sections"][1]["photo"] = "photo_2"
    doc["pages"][0]["sections"][2]["items"][0]["photo"] = "photo_3"
    doc = D.validate_document(doc)
    photos = given("photo_1", "photo_2", "photo_3")
    html = render(doc, photos)
    report = check_artifact(html, doc, photos)
    text = html.decode()
    assert report["ok"] and report["photos"] == 3 and "images" in report["checks"] and report["photoBytes"] > 60_000
    assert text.count('<div class="shot"><img ') == 3 and text.count('class="art"') == 1      # the second gallery item keeps its artwork
    assert 'class="s-hero l-' + layout + ' has-shot"' in text and '<div class="duo">' in text
    assert all(f'width="{p["width"]}" height="{p["height"]}"' in text for p in photos.values())   # sizes are stated, so nothing jumps as it loads
    assert len(html) - report["photoBytes"] < 64 * 1024


def test_rendering_refuses_a_photo_it_was_not_given():
    doc = D.validate_document(site(photo="photo_1"))
    with pytest.raises(ValueError):
        render(doc)
    with pytest.raises(ArtifactError) as err:
        check_artifact(render(doc, given("photo_1")), doc, {})
    assert err.value.code == "image_mismatch"


def _swap(a: str, b: str):
    return lambda html: html.replace(a, b, 1)


TAMPER = [
    ("another picture", lambda html: html.replace(P.data_uri(given("photo_1")["photo_1"]["body"]), P.data_uri(given("photo_2")["photo_2"]["body"]), 1), "image_mismatch"),
    ("a picture from the web", lambda html: re.sub(r'src="data:image/jpeg;base64,[^"]+"', 'src="https://example.com/a.jpg"', html, count=1), "forbidden_image"),
    ("a different kind of embedded file", _swap('src="data:image/jpeg;base64,', 'src="data:image/svg+xml;base64,'), "forbidden_image"),
    ("other words for the picture", _swap('alt="Picture 1 of the bakery"', 'alt="Call 555 0100"'), "image_mismatch"),
    ("a different stated size", _swap('width="640"', 'width="1"'), "image_mismatch"),
    ("a second copy of the picture", lambda html: html.replace("</figure>", '</figure><img src="' + P.data_uri(given("photo_1")["photo_1"]["body"]) + '" alt="x" width="1" height="1">', 1), "image_mismatch"),
    ("a handler on the picture", _swap(' alt="Picture 1', ' onerror="alert(1)" alt="Picture 1'), "forbidden_attribute"),
    ("more sources for the picture", _swap(' alt="Picture 1', ' srcset="https://example.com/a.jpg 2x" alt="Picture 1'), "forbidden_attribute"),
    ("a wider picture policy", _swap("; img-src data:", "; img-src data: https:"), "policy"),
    ("no picture policy", _swap("; img-src data:", ""), "policy"),
    ("a picture set as a background", _swap("</style>", ".shot{background:url(data:image/png;base64,AAAA)}</style>"), "policy"),
]


@pytest.mark.parametrize("name, change, code", TAMPER, ids=[t[0] for t in TAMPER])
def test_the_page_check_refuses_changed_pictures(name, change, code):
    doc = D.validate_document(site(photo="photo_1"))
    photos = given("photo_1")
    good = render(doc, photos)
    check_artifact(good, doc, photos)
    bad = change(good.decode("utf-8"))
    assert bad != good.decode("utf-8"), name
    with pytest.raises(ArtifactError) as err:
        check_artifact(bad.encode("utf-8"), doc, photos)
    assert err.value.code == code


def test_a_page_with_no_photos_may_not_carry_or_allow_pictures():
    doc = D.validate_document(site())
    good = render(doc).decode("utf-8")
    check_artifact(good.encode(), doc)
    uri = P.data_uri(given("photo_1")["photo_1"]["body"])
    for bad, code in ((good.replace("</h1>", f'</h1><img src="{uri}" alt="x" width="1" height="1">', 1), "image_mismatch"),
                      (good.replace("form-action 'none'", "form-action 'none'; img-src data:", 1), "policy")):
        with pytest.raises(ArtifactError) as err:
            check_artifact(bad.encode(), doc)
        assert err.value.code == code


# ───────── placing a photo without a model ─────────

def place(c, node: str, photo: str, **kw):
    body = {"clientMessageId": f"p{next(c._msg):04d}place", "baseVersion": c.head, "expectedRevision": c.revision, "place": {"node": node, "photo": photo}, **kw}
    r = c.post(f"/projects/{c.project}/messages", body)
    if r.status_code != 202:
        return r, None
    c.h.drain()
    status = c.job(r.json()["jobId"]).json()
    c.head, c.revision = status["headVersion"], status["revision"]
    return r, status


def test_a_photo_can_be_placed_and_taken_off_directly(h, monkeypatch):
    c = h.client()
    c.new_project()
    c.turn(PLAIN)
    assert upload(c, LOAF, "The van outside a customer's house").status_code == 201
    assert upload(c, SHOP, "The workbench").status_code == 201
    places = c.version()["photoPlaces"]
    assert places[0] == {"node": "intro", "label": "Top of the page", "photo": None} and all(p["photo"] is None for p in places)

    async def no_model(*a, **k):
        raise AssertionError("a direct placement must not call a model")
    monkeypatch.setattr(h.provider, "propose", no_model)

    r, status = place(c, "intro", "photo_2")
    assert status["state"] == "ready" and status["origin"] == "direct_edit", status
    assert status["reply"] == "Direct edit applied: put your photo on the top of the page. Everything else is unchanged."
    v = c.version()
    assert v["origin"] == "direct_edit" and v["photoPlaces"][0] == {"node": "intro", "label": "Top of the page", "photo": "photo_2"}
    assert v["diff"] == [{"path": "intro.photo", "change": "changed", "group": "art", "to": "photo_2"}]
    html = page(c)
    assert html.count("<img ") == 1 and 'alt="The workbench"' in html and P.data_uri(P.clean_jpeg(SHOP)[0]) in html
    messages = c.get(f"/projects/{c.project}/messages").json()["messages"]
    assert [m["text"] for m in messages if m["kind"] == "literal_edit"] == ["Photo: The workbench"]
    with h.store.tx(write=False) as tx:      # nothing was reserved or spent for it
        usage = tx.q("SELECT u.reserved_micros, u.cost_micros FROM site_usage u JOIN site_jobs j ON j.job_id=u.job_id WHERE j.kind='literal_edit'")
    assert [(u["reserved_micros"], u["cost_micros"] or 0) for u in usage] == [(0, 0)]

    _, same = place(c, "intro", "photo_2")
    assert same["state"] == "answered" and same["revision"] == v["number"]
    _, swapped = place(c, "intro", "photo_1")                       # choosing a place that has a photo replaces it
    assert swapped["state"] == "ready" and 'alt="The van outside a customer&#x27;s house"' in page(c) and page(c).count("<img ") == 1
    _, off = place(c, "intro", "none")
    assert off["reply"] == "Direct edit applied: took the photo off the top of the page. Everything else is unchanged."
    assert "<img" not in page(c) and c.version()["photoPlaces"][0]["photo"] is None
    assert [m["text"] for m in c.get(f"/projects/{c.project}/messages").json()["messages"] if m["kind"] == "literal_edit"][-1] == "Photo: taken off the page"


def test_direct_placement_is_checked_like_any_other_change(h):
    c = h.client()
    c.new_project()
    r, _ = place(c, "intro", "none")
    assert r.status_code == 422 and r.json()["error"]["code"] == "nothing_to_edit"
    c.turn(PLAIN)
    upload(c)
    missing, _ = place(c, "intro", "photo_7")
    assert missing.status_code == 404
    for bad in ("https://example.com/a.jpg", "photo_0", "", "data:image/jpeg;base64,AAAA"):
        r, _ = place(c, "intro", bad)
        assert r.status_code == 422, bad
    extra, _ = place(c, "intro", "photo_1", message="and make it blue")
    assert extra.status_code == 422
    text_only = next(s["id"] for s in c.version()["document"]["pages"][0]["sections"] if s["kind"] not in ("hero", "text", "gallery"))
    _, refused = place(c, text_only, "photo_1")                      # a part of the page that cannot show a photo
    assert refused["state"] == "failed" and refused["error"]["code"] == "unknown_target" and "<img" not in page(c)
    _, nowhere = place(c, "no_such_part", "photo_1")
    assert nowhere["state"] == "failed" and nowhere["revision"] == 1
    stale = c.post(f"/projects/{c.project}/messages", {"clientMessageId": "p9999place", "baseVersion": c.head, "expectedRevision": 0, "place": {"node": "intro", "photo": "photo_1"}})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "stale_base"
    other = h.client("owner-b")
    other.new_project()
    other.turn(PLAIN)
    other.project, mine = c.project, other.project                   # someone else's draft
    r, _ = place(other, "intro", "photo_1")
    assert r.status_code == 404
    other.project = mine
    r, _ = place(other, "intro", "photo_1")                          # their own draft has no such photo
    assert r.status_code == 404
    assert c.post(f"/projects/{c.project}/photos/photo_1/remove").status_code == 200
    gone, _ = place(c, "intro", "photo_1")
    assert gone.status_code == 404


def test_places_name_every_part_that_can_show_a_photo():
    doc = D.validate_document(site(photo="photo_1"))
    assert D.photo_places(doc) == [
        {"node": "intro", "label": "Top of the page", "photo": "photo_1"},
        {"node": "about", "label": "Beside “About the bakehouse”", "photo": None},
        {"node": "g1", "label": "“From the oven”, picture 1", "photo": None},
        {"node": "g2", "label": "“From the oven”, picture 2", "photo": None}]
    for p in D.photo_places(doc):                                     # every place offered really accepts a photo
        D.validate_document(D.apply_operations(doc, [{"op": "setPhoto", "target": p["node"], "photo": "photo_2"}]))
