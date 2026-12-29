"""Put the page and the daily job together: python build.py data.txt sectors.json ../index.html ../update.yml"""
import base64, gzip, json, pathlib, sys
here = pathlib.Path(__file__).parent
page = (here / "template.html").read_text(encoding="utf-8")
for mark, text in dict(CSS=here / "style.css", SECTORS=pathlib.Path(sys.argv[2]), AUTHOR=here / "author.json", CORE=here / "core.js", HIST=here / "hist.js", SCENE=here / "scene.js", SCATTER=here / "scatter.js", XLSX=here / "xlsx.js", APP=here / "app.js", DATA=pathlib.Path(sys.argv[1])).items():
    page = page.replace(f"/*{mark}*/", text.read_text(encoding="utf-8").replace("</script", "<\\/script"), 1)
pathlib.Path(sys.argv[3]).write_text(page, encoding="utf-8")
raw = gzip.decompress(base64.b64decode(pathlib.Path(sys.argv[1]).read_text()))
last = json.loads(raw[4:4 + int.from_bytes(raw[:4], "little")])["days"][-1]
job = (here / "update_days.py").read_text(encoding="utf-8").replace('"LAST_DAY"', f'"{last}"')
yml = (here / "update.template.yml").read_text(encoding="utf-8").replace("PYTHON_CODE", "\n".join("          " + l if l else "" for l in job.rstrip().split("\n")).lstrip())
out = pathlib.Path(sys.argv[4])
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(yml, encoding="utf-8")
print(f"{len(page) / 1e6:.1f} MB, last day {last}")
