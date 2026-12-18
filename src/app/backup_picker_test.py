import json
import shutil
from copy import deepcopy

from playwright.sync_api import sync_playwright


def check_picker(browser):
    page = browser.new_page(timezone_id="Asia/Shanghai")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(6000)
    page.clock.set_fixed_time("2026-03-09T02:00:00Z")
    page.goto("http://127.0.0.1:5511/")

    def click(label):
        page.get_by_role("button", name=label, exact=True).click()

    def manage():
        click("流水")
        click("数据管理")
        page.get_by_text("导入后将覆盖当前内容", exact=True).wait_for()

    def export():
        with page.expect_download() as download:
            click("导出备份数据")
        return json.loads(download.value.path().read_bytes())

    def select(data):
        with page.expect_file_chooser() as chooser:
            click("数据导入")
        chooser.value.set_files(dict(name="sample.json", mimeType="application/json",
                                     buffer=json.dumps(data).encode()))

    def choose(data, message):
        select(data)
        page.locator(".toast").filter(has_text=message).wait_for()

    def check(expected):
        disk = page.evaluate("""async () => {
          const db = await new Promise(resolve => {
            const req = indexedDB.open('pocket-budget')
            req.onsuccess = () => resolve(req.result)
          })
          const req = db.transaction('state').objectStore('state').get('main')
          const value = await new Promise(resolve => { req.onsuccess = () => resolve(req.result) })
          db.close()
          return value
        }""")
        assert disk == {k: expected[k] for k in ("schemaVersion", "records", "settings")}
        assert export() == expected
        assert page.evaluate("localStorage['pocket-budget.reconciliation-view']") == '{"备用金":true}'
        assert not errors, errors

    def reopen(expected):
        page.reload()
        manage()
        check(expected)

    manage()
    page.evaluate("""localStorage['pocket-budget.reconciliation-view']='{"备用金":true}'""")
    original = export()
    original["records"] = original["records"][:3]
    original["settings"]["anchors"] = [dict(day="2026-03-09", account="备用金", amount=1.234)]
    choose(original, "已导入备份数据")
    reopen(original)

    replacement = deepcopy(original)
    replacement["records"] = replacement["records"][:2]
    replacement["settings"]["anchors"] = []
    invalid = deepcopy(replacement)
    invalid["settings"]["budgets"] = True
    duplicate = deepcopy(replacement)
    duplicate["records"][1]["id"] = duplicate["records"][0]["id"]
    for broken in (invalid, duplicate):
        choose(broken, "导入失败")
        check(original)
        reopen(original)

    with page.expect_file_chooser() as chooser:
        click("数据导入")
    chooser.value.set_files([])
    check(original)

    page.evaluate("""() => {
      File.prototype.arrayBuffer = () => new Promise((resolve, reject) => {
        window.failRead = () => reject(new Error("read"))
      })
    }""")
    select(replacement)
    page.wait_for_function("!!window.failRead")
    assert page.get_by_role("button", name="正在导入…", include_hidden=True).is_disabled()
    page.keyboard.press("Escape")
    assert not page.locator(".toast").count()
    page.evaluate("window.failRead()")
    page.locator(".toast").filter(has_text="无法读取").wait_for()
    check(original)
    reopen(original)

    page.evaluate("""() => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function(...args) {
        const req = put.apply(this, args)
        req.addEventListener('success', () => {
          window.abortedAfterWrite = true
          this.transaction.abort()
        })
        return req
      }
    }""")
    choose(replacement, "保存失败")
    assert page.evaluate("window.abortedAfterWrite")
    check(original)
    reopen(original)

    legacy = deepcopy(original)
    legacy["schemaVersion"] = 2
    del legacy["records"]
    legacy["events"] = [dict(id="m", kind="commitment", item="物业费", periodKey="2026-03",
                             paid=False, amount=25, ts=1773021600000)]
    settings = legacy["settings"]
    del settings["anchors"]
    settings["pools"] = [dict(b, weekAllow=10) for b in settings.pop("budgets")]
    settings["commitments"] = [dict(name="物业费", amount=25)]
    del settings["fixedExpenses"]
    expected = deepcopy(replacement)
    expected["records"] = [dict(legacy["events"][0], kind="fixed")]
    expected["settings"]["fixedExpenses"] = settings["commitments"]
    choose(legacy, "已导入备份数据")
    reopen(expected)
    choose(dict(replacement, records=[]), "已导入备份数据")
    reopen(dict(replacement, records=[]))
    page.context.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        check_picker(playwright.chromium.launch(executable_path=shutil.which("chromium")))
