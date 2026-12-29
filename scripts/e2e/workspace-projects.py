"""Local Workspace project regression test, using a fresh browser profile for each viewport.

Start Next.js locally in production mode or with VERCEL_ENV=production.
Install Python Playwright and Chromium, then run:
BASE_URL=http://127.0.0.1:3000 python3 scripts/e2e/workspace-projects.py

Optional: CHROMIUM_EXECUTABLE, E2E_SCREENSHOTS (directory).
All project APIs and GitHub downloads are intercepted, with no account or compute access.
"""
import json
import os
import re
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

BASE = os.getenv("BASE_URL", "http://127.0.0.1:3000").rstrip("/")
ORIGIN = urlsplit(BASE)
if ORIGIN.hostname not in {"localhost", "127.0.0.1", "::1"} or ORIGIN.scheme not in {"http", "https"}:
    raise ValueError("Use a local Next.js server")
LIST = BASE + "/projects/workspace"
I18N = Path(__file__).resolve().parents[2] / "app/playground/Playground.i18n"
FILES = {f"project-file-{n:02}.ts": f"export const id = {n};" for n in range(1, 21)}
ONE, TWO, *REST = list(FILES)
NOTE = "// Текст после миграции"
GITHUB = "https://github.com/workspace-fixture/react-demo"
SHA = "a" * 40
GIT_FILE = "<p>GitHub fixture</p>"
GIT_RESPONSES = {
    "https://api.github.com/repos/workspace-fixture/react-demo/commits?per_page=1":
        [{"sha": SHA, "commit": {"tree": {"sha": SHA}}}],
    f"https://api.github.com/repos/workspace-fixture/react-demo/git/trees/{SHA}?recursive=1":
        {"tree": [{"path": "index.html", "size": len(GIT_FILE), "type": "blob", "mode": "100644"}]},
    f"https://raw.githubusercontent.com/workspace-fixture/react-demo/{SHA}/index.html": GIT_FILE,
}


class MockAccount:
    """Model per-project read, write and revision checks, separate from guest storage."""

    owner = "local-ui-test"

    def __init__(self, fixture):
        self.rows = {}
        self.writes = set()
        self.errors = []
        self.create("default", "", {"workspace": fixture, "archive": None, "limited": False})

    def create(self, uid, name, backup):
        self.rows[uid] = {
            "name": name, "id": uid, "type": "other", "revision": str(uuid4()),
            "updatedAt": datetime.now(timezone.utc).isoformat(), "backup": backup,
        }

    def dispatch(self, route):
        url = urlsplit(route.request.url)
        method = route.request.method
        data = route.request.post_data_json or {}
        if method != "GET" and data.get("owner") != self.owner:
            self.errors.append("Missing owner")
            return route.fulfill(status=403, json={})
        if url.path == "/api/workspace-linux/project":
            uid = parse_qs(url.query).get("id", [None])[0]
            if uid not in self.rows:
                self.errors.append("Unknown or unscoped project")
                return route.fulfill(status=404, json={})
            row = self.rows[uid]
            if method == "GET":
                return route.fulfill(json={"owner": self.owner, "project": row})
            if method == "PUT" and row["revision"] == data.get("base"):
                row["revision"] = data["revision"]
                row["updatedAt"] = datetime.now(timezone.utc).isoformat()
                row["backup"] = {key: data[key] for key in ("workspace", "archive", "limited")}
                self.writes.add(uid)
                return route.fulfill(json={"revision": row["revision"]})
        elif method == "GET":
            items = [{k: v for k, v in row.items() if k != "backup"} for row in self.rows.values()]
            return route.fulfill(json={"owner": self.owner, "projects": items})
        elif method == "POST":
            uid = str(uuid4())
            if source := data.get("copyFrom"):
                row = self.rows[source["id"]]
                assert row["revision"] == source["revision"]
                backup = row["backup"]
            else:
                backup = data["backup"]
            self.create(uid, data["name"], backup)
            return route.fulfill(json={"id": uid}, status=201)
        elif data.get("id") in self.rows:
            row = self.rows[data["id"]]
            if row["revision"] == data.get("revision") and row["updatedAt"] == data.get("updatedAt"):
                if method == "DELETE":
                    del self.rows[data["id"]]
                elif method == "PATCH":
                    row["name"] = data["name"]
                    row["updatedAt"] = datetime.now(timezone.utc).isoformat()
                return route.fulfill(json={"ok": True})
        self.errors.append(f"Unexpected operation or stale revision: {method} {url.path}")
        return route.fulfill(status=409, json={"error": "conflict"})


def scenario(browser, width, height, lang, account=False):
    mobile = width < 768
    context = browser.new_context(viewport={"width": width, "height": height}, locale=lang,
                                  has_touch=mobile, is_mobile=mobile, service_workers="block")
    page = context.new_page()
    page.set_default_timeout(10_000)
    page.set_default_navigation_timeout(75_000)
    fixture = {"entry": ONE, "folders": [], "files": [{"name": k, "content": v} for k, v in FILES.items()]}
    cloud = MockAccount(fixture) if account else None
    errors = cloud.errors if cloud else []
    page.on("pageerror", lambda error: errors.append(str(error)[:200]))
    labels = json.loads((I18N / (lang + ".json")).read_text(encoding="utf8"))

    def msg(key, **params):
        return labels["playground." + key].format(**params)

    def intercept(route):
        request = route.request
        if request.url in GIT_RESPONSES:
            data = GIT_RESPONSES[request.url]
            return route.fulfill(body=data if isinstance(data, str) else json.dumps(data),
                                 headers={"Access-Control-Allow-Origin": "*"})
        url = urlsplit(request.url)
        if (url.scheme, url.netloc) != (ORIGIN.scheme, ORIGIN.netloc):
            return route.abort()
        if not url.path.startswith("/api/"):
            return route.continue_()
        if cloud and url.path in ("/api/workspace-linux/project", "/api/workspace-linux/projects"):
            return cloud.dispatch(route)
        if url.path.startswith("/api/workspace-linux/") and request.method != "GET":
            errors.append(f"Unexpected guest operation: {request.method} {url.path}")
        if url.path == "/api/playground":
            return route.fulfill(json={"enabled": False, "remainingSeconds": 0, "totalSeconds": 0, "active": False})
        return route.fulfill(status=401, json={})

    context.route("**/*", intercept)
    if not cloud:
        page.add_init_script("""
        if (window === top && !sessionStorage.getItem('fixture-initialized')) {
            sessionStorage.setItem('fixture-initialized', 'yes');
            sessionStorage.setItem('gareev-playground-files-v2', JSON.stringify({
                ...%s, expires: Date.now() + 3600000
            }));
        }
    """ % json.dumps(fixture))

    def screenshot(name):
        if folder := os.getenv("E2E_SCREENSHOTS"):
            Path(folder).mkdir(exist_ok=True, parents=True)
            page.screenshot(path=str(Path(folder) / f"{name}-{width}.png"))

    def role(kind, name, parent=page):
        return parent.get_by_role(kind, name=name, exact=True)

    def press(locator):
        locator.tap() if mobile else locator.click()

    def button(key, parent=page, **params):
        return role("button", msg(key, **params), parent)

    def check_width():
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "Page overflow"

    def catalog(count):
        expect(page).to_have_url(LIST)
        expect(role("heading", msg("catalogHeading"))).to_be_visible()
        expect(page.get_by_text(msg("catalogLocal"), exact=True)).to_be_visible(visible=not account)
        expect(page.locator("tbody a")).to_have_count(count)
        check_width()

    def back(count):
        press(role("link", "Workspace"))
        catalog(count)

    switcher = button("switchProject")
    tabs = page.get_by_role("tab", include_hidden=True)
    entries = page.get_by_role("treeitem", include_hidden=True)
    explorer = role("complementary", msg("explorer"))

    def opened(title, count):
        expect(switcher).to_contain_text(title, timeout=45_000)
        expect(button("newFile", explorer)).to_be_enabled()
        expect(entries).to_have_count(count)
        check_width()

    def pick(name):
        if mobile and not explorer.is_visible():
            press(button("mobileFiles"))
        press(role("treeitem", name))
        editor = role("textbox", name)
        expect(editor).to_be_visible()
        return editor

    def append(editor, note):
        press(editor)
        editor.press("Control+End")
        editor.press("Enter")
        page.keyboard.insert_text(note)
        expect(editor).to_contain_text(note)
        if cloud:
            expect(page.get_by_text(msg("projectSaved"), exact=True)).to_be_visible()

    def action(name, command):
        press(button("catalogMore", name=name))
        press(role("menuitem", msg(command)))

    def tab_action(command):
        press(button("tabActions"))
        press(role("menuitem", msg(command)))

    def submit(title, apply, name=None):
        dialog = role("dialog", msg(title))
        if name is not None:
            role("textbox", msg("catalogField"), dialog).fill(name)
        press(button(apply, dialog))
        expect(dialog).not_to_be_visible()

    def remove(name, remaining):
        action(name, "delete")
        submit("catalogDeleteTitle", "delete")
        catalog(remaining)
        expect(role("link", name)).to_have_count(0)

    try:
        page.goto(LIST)
        catalog(1)
        first = msg("firstProject")
        first_link = role("link", first)
        expect(first_link).to_have_attribute("href", "/projects/workspace/default")
        page.reload()
        catalog(1)
        press(first_link)
        opened(first, 20)
        expect(tabs).to_have_count(1)
        expect(pick(ONE)).to_contain_text(FILES[ONE])
        append(pick(TWO), NOTE)
        press(button("closeTab", name=TWO))
        expect(tabs).to_have_count(1)
        expect(pick(TWO)).to_contain_text(NOTE)
        for name in REST:
            pick(name)
        expect(tabs).to_have_count(20)
        screenshot("twenty-tabs")
        tab_action("closeOtherTabs")
        expect(tabs).to_have_count(1)
        pick(ONE)
        tab_action("closeAllTabs")
        page.reload()
        opened(first, 20)
        expect(tabs).to_have_count(0)
        expect(pick(TWO)).to_contain_text(NOTE)
        pick(ONE)
        back(1)
        print(width, "PASS legacy draft, 20 tabs, close/reopen and reload", flush=True)

        second = "Sketch"
        press(button("catalogCreate"))
        dialog = role("dialog", msg("catalogCreate"))
        field = role("textbox", msg("catalogField"), dialog)
        for disallowed in ("../test", first.upper()):
            field.fill(disallowed)
            expect(button("create", dialog)).to_be_disabled()
        submit("catalogCreate", "create", second)
        opened(second, 0)
        second_url = page.url
        page.go_back()
        catalog(2)
        expect(role("link", second)).to_be_visible()
        page.go_forward()
        opened(second, 0)
        assert re.fullmatch(re.escape(LIST) + r"/[0-9a-f-]{36}", second_url), second_url
        press(button("newFile", explorer))
        role("textbox", msg("filename")).fill(TWO)
        press(button("create", explorer))
        append(role("textbox", TWO), "// independent")
        press(switcher)
        press(role("menuitem", first))
        opened(first, 20)
        expect(tabs).to_have_count(2)
        expect(pick(TWO)).to_contain_text(NOTE)
        expect(role("textbox", TWO)).not_to_contain_text("independent")
        press(switcher)
        press(role("menuitem", second))
        opened(second, 1)
        expect(pick(TWO)).to_contain_text("independent")
        expect(tabs).to_have_count(1)
        back(2)
        action(second, "catalogRename")
        renamed = "Макет"
        submit("catalogRenameTitle", "catalogRename", renamed)
        expect(role("link", renamed)).to_have_attribute("href", urlsplit(second_url).path)
        search = page.get_by_placeholder(msg("catalogSearch"))
        search.fill("no-such-project")
        expect(page.get_by_text(msg("catalogNoMatches"), exact=True)).to_be_visible()
        press(button("catalogReset"))
        search.fill("мак")
        expect(page.locator("tbody a")).to_have_count(1)
        expect(role("link", renamed)).to_be_visible()
        search.fill("")
        catalog(2)
        print(width, "PASS create, same filename, switch, rename and search", flush=True)

        copy = "Copy"
        action(first, "catalogDuplicate")
        submit("catalogDuplicateTitle", "catalogDuplicate", copy)
        opened(copy, 20)
        append(pick(TWO), "// copy only")
        back(3)
        press(first_link)
        opened(first, 20)
        expect(pick(TWO)).not_to_contain_text("copy only")
        back(3)
        screenshot("project-list")
        with page.expect_download() as downloaded:
            action(copy, "catalogDownload")
        archive = downloaded.value.path()
        with zipfile.ZipFile(archive) as zip_file:
            assert set(zip_file.namelist()) == set(FILES)
            content = zip_file.read(TWO).decode("utf8")
            assert NOTE in content and "copy only" in content
        imported = "From ZIP"
        press(button("catalogImport"))
        file_input = page.locator('input[type="file"][accept*="zip"]')
        dialog = role("dialog", msg("catalogImportTitle"))
        file_input.set_input_files({"name": "bad.zip", "mimeType": "application/zip", "buffer": b"invalid"})
        press(button("catalogImport", dialog))
        expect(dialog.get_by_role("alert")).to_contain_text(msg("invalidArchive"))
        file_input.set_input_files({"name": "source.zip", "mimeType": "application/zip", "buffer": archive.read_bytes()})
        submit("catalogImportTitle", "catalogImport", imported)
        opened(imported, 20)
        expect(pick(TWO)).to_contain_text("copy only")
        page.go_back()
        catalog(4)
        expect(role("link", imported)).to_be_visible()
        print(width, "PASS independent duplicate, ZIP export and reimport", flush=True)

        press(button("catalogImport"))
        press(role("radio", "GitHub"))
        role("textbox", msg("catalogRepository")).fill(GITHUB)
        submit("catalogImportTitle", "catalogImport", "Git")
        opened("Git", 1)
        expect(pick("index.html")).to_contain_text("GitHub fixture")
        back(5)
        action(renamed, "delete")
        submit("catalogDeleteTitle", "cancel")
        catalog(5)
        for n, title in enumerate(["Git", imported, copy, renamed]):
            remove(title, 4 - n)
        page.goto(second_url)
        expect(page.get_by_text(msg("catalogMissing"), exact=True)).to_be_visible()
        expect(switcher).to_have_count(0)
        press(role("link", msg("catalogHeading")))
        catalog(1)
        press(first_link)
        opened(first, 20)
        expect(pick(TWO)).to_contain_text(NOTE)
        if cloud:
            assert set(cloud.rows) == {"default"}
            assert len(cloud.writes) == 3 and "default" in cloud.writes, cloud.writes
        print(width, "PASS mocked GitHub, cancel, remove and legacy project intact", flush=True)
        back(1)
        remove(first, 0)
        page.reload()
        catalog(0)
        expect(page.get_by_text(msg("catalogEmpty"), exact=True)).to_be_visible()
        assert not errors, errors
        print(width, "PASS deleted link, empty state and reload", flush=True)
    except Exception:
        print(page.url, page.locator("body").inner_text()[:1300], errors, flush=True)
        screenshot("failure")
        raise
    finally:
        context.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_EXECUTABLE"))
        try:
            for case in [(1280, 800, "en"), (390, 844, "ru"), (320, 680, "ru")]:
                scenario(browser, *case)
            scenario(browser, 1024, 768, "en", account=True)
        finally:
            browser.close()
