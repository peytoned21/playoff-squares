#!/usr/bin/env python3
"""Assemble index.html from src/template.html + src/core.js + src/app.js. Run after editing src/."""
import os
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rd = lambda p: open(os.path.join(R, p), encoding="utf-8").read()
html = rd("src/template.html").replace("/*CORE*/", rd("src/core.js")).replace("/*ODDS*/", rd("src/odds.js")).replace("/*APP*/", rd("src/app.js").replace("  /*FX*/", rd("src/fx.js")).replace("  /*COLORS*/", rd("src/colors.js")).replace("  /*CHART*/", rd("src/chart.js")).replace("  /*SWEAT*/", rd("src/sweat.js")).replace("  /*PROJ*/", rd("src/proj.js")).replace("  /*MODEL*/", rd("src/model.js")))
open(os.path.join(R, "index.html"), "w", encoding="utf-8").write(html)
print("index.html", len(html), "bytes")
