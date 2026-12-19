# Demo transcript: local fixture run, 2026-12-19

Run with `python3 scripts/site_dev.py --reset` on 127.0.0.1:8787, driven in Chromium, signed in as local test user A.
Every response is a **recorded fixture**, not AI. Mode badge throughout: "Test response · No live AI". Nothing was published.
Text below is read back from the API (`/messages`, `/versions`) after the run, not retyped.

The run was done twice: once on the first version of the code (rows 1–12, then the reload, restore, second-user and phone checks)
and once on the final code (rows 1–6 and 11–12 again, then the held-back change, reload and delete). Both runs produced the same
bytes: version 3 has SHA-256 `a22e658d1397…` in each.

| # | Who | Kind | Text | Version |
|---|-----|------|------|---------|
| 1 | You | message | Design a website for a traveling telescope repair workshop. No prices, phone numbers or invented credentials. | → v1 |
| 2 | Drift | reply (fixture) | I drafted Telescope Repair Workshop: a one-page site with 4 sections, including What the workshop can look at, How a visit works, Start with a description. Kept your rules: no invented credentials, no phone numbers, no prices. Suggested copy is marked for your review. | v1 |
| 3 | You | message | Make it midnight blue and change only the headline to Clear skies start with clear optics. | → v2 |
| 4 | Drift | reply (fixture) | I changed the colour palette to midnight and changed the headline. Everything else is unchanged. | v2 |
| 5 | You | message | What evidence did you use? | none |
| 6 | Drift | answer (fixture) | You supplied the kind of business and three restrictions: no prices, no phone numbers and no invented credentials. The services and visit steps are suggested copy that I wrote from that description. None of it is verified. | no new version |
| 7 | You | message | Keep those constraints and add a FAQ [fixture:slow] *(held until stopped)* | none |
| 8 | Drift | notice (system) | Stopped. No changes applied. | still v2 |
| 9 | You | message | Publish it | none |
| 10 | Drift | unsupported (system) | I can't publish, send, book or connect anything from here. Publication needs a separate, approved publishing flow, which is not available yet. You can export this version as an HTML file. | still v2 |
| 11 | You | message | Keep those constraints and add a FAQ | → v3 |
| 12 | Drift | reply (fixture) | I added “Questions before a visit”. Everything else is unchanged. | v3 |

## Stored versions

| Version | Origin | Bytes | SHA-256 | Published |
|---|---|---|---|---|
| 4 | restore of version 1 | 6879 | 5420f9e9db0b9573042d073e06542eceea54141a1c39552666b13e0c4c3ad835 | no |
| 3 | fixture | 7583 | a22e658d139730a1c1994032dfa902664e7eaf1249a0a1f8aa806a4063e5ff7f | no |
| 2 | fixture | 6880 | 6cec709c4aa305d787bec9bf0ce3d1acc5f69eb339f920659dc1e71f64ff071e | no |
| 1 | fixture | 6879 | 5420f9e9db0b9573042d073e06542eceea54141a1c39552666b13e0c4c3ad835 | no |

Version 4 was made by pressing **Restore this version** on version 1. It is a new head with the same bytes as version 1;
versions 2 and 3 stay in the history. Server message: "Restored version 1 as version 4. No model was used."

## Other checks in the browser

| Check | What happened |
|---|---|
| Export | Page script fetched `/projects/{id}/versions/{versionId}/export` for version 3: attachment `drift-site-v3.html`, `application/octet-stream`, 7583 bytes, SHA-256 equal to the version record and the preview label. The page's own Export link saves those same verified bytes from memory, typed as a plain file. |
| Reload after a full server restart | After signing in again, the draft, its messages and the verified preview came back (screenshot 06). |
| Second user | Test user B saw 0 projects and got 404 on all 11 probes of user A's project, messages, versions, artifact, export, job, cancel, send and restore (screenshot 08). |
| Phone width | At 390 px the chat stacks above a responsive preview (screenshot 09). |
| Agreement before a first message | Send stays disabled until the box is ticked. The notice read: "I agree that my messages are stored on Drift’s server to build this test draft. No AI is used. Private drafts are kept for 30 days after the last change, then deleted. You can delete a project at any time." |
| A business with no recording | "Make me a designated website whose whole purpose is to sell plants" → "Test mode has no recorded response for that message, so nothing changed. No live AI is connected." No template was substituted. |
| A change while an older version is on screen | With version 1 on screen, "Keep those constraints and add a FAQ" was held back: "You were viewing version 1. Changes apply to the latest version, which is shown now. To continue from version 1, restore it first." Sent again, it made version 3 (screenshot 10). |
| Delete | **Delete this draft** → **Really delete?** → "That draft was deleted and can no longer be opened. It is erased from the server by 2026-12-26." The project list was then empty and the agreement box was shown again (screenshot 11). |

## Screenshots

| File | Shows |
|---|---|
| `01-signed-in-fixture-mode.jpg` | Signed in, mode badge |
| `02-first-message-version-1.jpg` | First message → version 1 |
| `03-compound-edit-and-question.jpg` | Compound edit → version 2; grounded answer, no new version |
| `04-working-before-stop.jpg` | Working state before Stop |
| `05-stop-publish-faq-version-3.jpg` | Stop, publish refusal, FAQ → version 3 |
| `06-reload-after-restart-draft-restored.jpg` | Draft restored after a server restart |
| `07-restore-version-1-as-version-4.jpg` | Restore creates version 4 |
| `08-second-user-sees-nothing.jpg` | A second user sees nothing |
| `09-phone-width-390.jpg` | 390 px layout |
| `10-change-held-back-while-viewing-older-version.jpg` | Final code: change held back, then version 3 |
| `11-draft-deleted-consent-asked-again.jpg` | Final code: draft deleted, agreement asked again |

Screenshots 01–09 are from the first run, before the agreement box and the Delete button existed. Not covered in a browser:
WebKit, widths 320 / 768 / 1440 px, keyboard-only use and a screen reader.

## Second pass (same day): build screen and new renderer

Fresh test user B, fixture mode, `drift-static-2`:

1. Agreement ticked, then "A telescope repair workshop for amateur astronomers".
2. The preview area showed the build screen: page outline, "Building your website", steps Reading / Writing / Building / Checking.
3. Version 1 appeared in the preview without a reload (sha256 `5343e94fc9fe…`): centred serif masthead, star artwork on a soft
   panel, services as a list with detail, numbered visit steps, accent call-to-action band.
4. As test user A (an older draft): a held request showed the thin "Planning the change…" strip above the existing page, which
   stayed visible; Stop returned "Stopped. No changes applied."; an unrecorded message got "Test mode has no recorded response…".
   That draft's version 1 still shows its original bytes (`5420f9e9db0b…`), as stored versions should.

| File | Shows |
|---|---|
| `12-build-screen.jpg` | Build screen during a first build |
| `13-preview-after-build.jpg` | Live preview after the build, new renderer |
| `14-sample-plants.jpg` | Sample: forest, serif, airy, round |
| `15-sample-accounts.jpg` | Sample: ink, mono, compact, square |
| `16-sample-surf.jpg` | Sample: ocean, sans, regular, round |
| `17-sample-ramen.jpg` | Sample: ember, sans, regular, soft |

The four samples are hand-written documents (`scripts/site_gallery.py`), not model output. All four had no horizontal overflow at
320 px, and the FAQ opened on click with no script.

## Third pass: advisor characters

`node scripts/bot_gallery.mjs` wrote a page with 56 drawings (eight characters at six sizes and states). In the built-in browser:
all eight rendered, every gradient id on the page was unique (497 of 497), the hovered button's character hopped and the yellow one
opened its eyes, all 56 turned toward the pointer, and the row marked as thinking looked up. Screenshot: `screenshots/18-advisor-characters.png`.
`node --test qa/*.test.mjs`: 53 pass, 0 fail.

## Fourth pass: parts a visitor can use

`python3 scripts/site_gallery.py` wrote five samples; the new one is a bakery that uses the strip, the priced menu, the estimator and tabs.
In the built-in browser at 1280 px, on `gallery/bakery.html`:

| Action | Result |
|---|---|
| Load | Total shows $60 (first size, sponge included) |
| Tick 12 to 16, dark chocolate, flowers, delivery | $155 (95 + 15 + 25 + 20) |
| Reload, tick 12 to 16, lemon, flowers, message | $135 (95 + 10 + 25 + 5); screenshot `screenshots/20-bakery-price-estimator.jpg` |
| At 375 px, tick the two-tier size | $180, no horizontal overflow |
| Click the Cakes tab | Only the Cakes panel is shown |

No console errors from the page. Through the service in test mode (automated, `test_working_parts.py`): a draft, then
"Add a price calculator…" with four amounts gives revision 2 with four counter rules; "Change collimation to $70." gives
revision 3 with one changed path; the same request with one amount the user never gave is refused as `ungrounded`.
`pytest tests/sites`: 228 passed.

## Fifth pass: the owner's own photos

`python3 scripts/site_dev.py --reset` on 127.0.0.1:8787 (test mode, no AI), built-in browser at 1280 px, signed in as test user A.
The pictures are synthetic test files from `backend/tests/sites/photos/`.

| Action | Result |
|---|---|
| Open Photos before agreeing | Picker disabled, "Agree to the notice above before adding a photo." |
| Tick the agreement, choose `big-original.png` (2400×3000) | Preview and a required description field; stored as a 1280×1600 JPEG of 39 KB, `photo_1`, "1 of 8" |
| "Design a website for a traveling telescope repair workshop." | Version 1 opens with the photo at the top; screenshot `screenshots/21-photo-first-page-opens-with-upload.jpg` |
| Add `shopfront-landscape.jpg` with a description | "2 of 8"; its menu offers "Top of the page (replaces the photo there)" |
| "Add a gallery of my photos." | Version 2 with an "In pictures" section showing both, captions from the descriptions; screenshot 22 |
| Menu on the second photo: Top of the page | Version 3, labelled "Direct edit", no model call; screenshot 23 |
| Choose `too-small.jpg` (16×16) | "That picture is too small to use on a page."; nothing stored; screenshot 25 |
| Menu on the first photo: Take off: "In pictures", picture 1 | Version 4; its Remove button becomes active |
| Remove the first photo | List shows one photo, "1 of 8" |
| Reload | The remaining photo, its thumbnail and its places come back |
| 375 px wide | No horizontal overflow; message box and Send stay in view with the panel open; screenshot 24 |

Two things found and fixed during this run: the picker stayed disabled after ticking the agreement, and with the panel open on a
phone-sized screen the message box was pushed out of view. No new console errors from the page.
`pytest tests/sites`: 290 passed. `node --test qa/*.test.mjs`: 65 pass, 0 fail. `contracts/check_examples.py`: PASS.

