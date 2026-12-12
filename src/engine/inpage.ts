/**
 * Code that runs inside the browser page. Kept as a plain string so bundlers
 * (Next, tsx, tsup) cannot inject helpers that do not exist in the page.
 *
 * Call as: page.evaluate(`(${IN_PAGE})(${JSON.stringify(opts)})`)
 *
 * mode "human": page loaded with JavaScript on. Returns the text a sighted
 *   person sees plus hidden chunks with reasons (used to explain content that
 *   the page's own scripts hide).
 * mode "agent": raw HTML loaded with JavaScript off. Wraps every hidden text
 *   node in sentinels  \uE000<groupId>\uE001 ... \uE002  so the reason survives
 *   the trip through turndown, and returns body HTML, groups and comments.
 */
export const IN_PAGE = String.raw`(opts) => {
  var MODE = opts.mode;
  var STRONG = { "display-none":1, "hidden-attr":1, "visibility-hidden":1, "opacity-zero":1, "zero-size":1,
    "visually-hidden":1, "offscreen":1, "clipped":1, "tiny-font":1, "transparent-text":1, "same-color":1, "noscript":1 };
  var SKIP = { SCRIPT:1, STYLE:1, TEMPLATE:1, HEAD:1, TITLE:1, META:1, LINK:1, IFRAME:1, OBJECT:1 };
  var BLOCKISH = { block:1, flex:1, grid:1, "list-item":1, table:1, "table-row":1, "table-cell":1, "table-caption":1, "flow-root":1 };
  var root = document.documentElement;
  var docW = Math.max(root.scrollWidth, window.innerWidth);
  var docH = Math.max(root.scrollHeight, window.innerHeight);
  var sx = window.scrollX, sy = window.scrollY;

  function desc(el) {
    if (!el || !el.tagName) return "";
    var s = "<" + el.tagName.toLowerCase();
    if (el.id) s += " id=" + el.id;
    var cls = (el.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean).slice(0, 3);
    if (cls.length) s += " class=" + cls.join(".");
    return s + ">";
  }
  function selector(el) {
    var parts = [];
    for (var i = 0; el && el.nodeType === 1 && i < 4; i++, el = el.parentElement) {
      var p = el.tagName.toLowerCase();
      if (el.id) { parts.unshift(p + "#" + el.id); break; }
      var cls = (el.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean).slice(0, 2);
      if (cls.length) p += "." + cls.join(".");
      parts.unshift(p);
    }
    return parts.join(" > ");
  }
  function parseColor(c) {
    var m = /rgba?\(([^)]+)\)/.exec(c || "");
    if (!m) return null;
    var p = m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  function lum(c) {
    function ch(v) { v = v / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
  }
  function contrast(a, b) {
    var la = lum(a), lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  var memo = new Map();
  function info(el) {
    if (!el || el.nodeType !== 1) return null;
    var hit = memo.get(el);
    if (hit) return hit;
    var parent = el.parentElement;
    var pi = parent ? info(parent) : null;
    var cs = getComputedStyle(el);
    var r = {
      cs: cs,
      reasons: pi ? pi.reasons.slice() : [],
      root: pi ? pi.root : null,
      visRoot: null,
      clippers: pi ? pi.clippers : [],
      gradientText: pi ? pi.gradientText : false,
      bg: undefined
    };
    function add(code, detail) {
      for (var i = 0; i < r.reasons.length; i++) if (r.reasons[i].code === code) return;
      r.reasons.push({ code: code, detail: detail });
      if (!r.root) r.root = el;
    }
    if (cs.display === "none") add(el.hasAttribute("hidden") ? "hidden-attr" : "display-none",
      (el.hasAttribute("hidden") ? "hidden attribute on " : "display: none on ") + desc(el));
    if (cs.visibility !== "visible") r.visRoot = (pi && pi.visRoot) || el;
    if (parseFloat(cs.opacity) < 0.05) add("opacity-zero", "opacity: " + cs.opacity + " on " + desc(el));
    if (el.getAttribute("aria-hidden") === "true") add("aria-hidden", "aria-hidden=\"true\" on " + desc(el) + " (screen readers skip it)");
    if (el.tagName === "NOSCRIPT") add("noscript", "inside <noscript>: only shown when JavaScript is off");
    if (parent && parent.tagName === "DETAILS" && !parent.open && el.tagName !== "SUMMARY")
      add("collapsed", "inside a closed <details> (visible after a click)");
    var clipProp = cs.clip && cs.clip !== "auto" && /rect\(\s*0/.test(cs.clip);
    var clipPath = cs.clipPath && /inset\(\s*(50|100)%|circle\(\s*0/.test(cs.clipPath);
    if (clipProp || clipPath) add("visually-hidden", "clipped to nothing (screen-reader-only CSS) on " + desc(el));
    if (cs.overflowX === "hidden" || cs.overflowX === "clip" || cs.overflowY === "hidden" || cs.overflowY === "clip") {
      r.clippers = r.clippers.concat([el]).slice(-6);
    }
    if (cs.backgroundClip === "text" || cs.webkitBackgroundClip === "text") r.gradientText = true;
    memo.set(el, r);
    return r;
  }
  function effectiveBg(el) {
    var chainEls = [];
    for (var e = el; e && e.nodeType === 1; e = e.parentElement) {
      var i = info(e);
      if (i.bg !== undefined) { break; }
      chainEls.push(e);
    }
    var result = e && e.nodeType === 1 ? info(e).bg : { r: 255, g: 255, b: 255, a: 1 };
    for (var k = chainEls.length - 1; k >= 0; k--) {
      var ci = info(chainEls[k]);
      if (result === null) { ci.bg = null; continue; }
      if (ci.cs.backgroundImage && ci.cs.backgroundImage !== "none") { result = null; ci.bg = null; continue; }
      var c = parseColor(ci.cs.backgroundColor);
      if (c && c.a >= 0.5) result = c;
      ci.bg = result;
    }
    return result;
  }

  function textReasons(node) {
    var p = node.parentElement;
    var pi = info(p);
    var reasons = pi.reasons.slice();
    var key = pi.root;
    function add(code, detail, el) {
      for (var i = 0; i < reasons.length; i++) if (reasons[i].code === code) return;
      reasons.push({ code: code, detail: detail });
      if (!key) key = el || p;
    }
    if (pi.visRoot) add("visibility-hidden", "visibility: " + pi.cs.visibility + " on " + desc(pi.visRoot), pi.visRoot);
    if (p.tagName === "DETAILS" && !p.open) add("collapsed", "inside a closed <details> (visible after a click)", p);
    var strong = reasons.some(function (r) { return STRONG[r.code]; });
    if (!strong) {
      var range = document.createRange();
      range.selectNodeContents(node);
      var b = range.getBoundingClientRect();
      if (b.width < 0.5 || b.height < 0.5) {
        add("zero-size", "text renders with no size inside " + desc(p), p);
      } else {
        var x = b.left + sx, y = b.top + sy;
        if (x + b.width <= 0 || y + b.height <= 0 || x >= docW || x >= window.innerWidth * 2 || y >= docH) {
          add("offscreen", "positioned off the page at (" + Math.round(x) + ", " + Math.round(y) + ") in " + desc(p), p);
        } else {
          for (var k = pi.clippers.length - 1; k >= 0; k--) {
            var c = pi.clippers[k];
            var cr = c.getBoundingClientRect();
            if (cr.width <= 2 || cr.height <= 2) { add("visually-hidden", "squeezed into a " + Math.round(cr.width) + "x" + Math.round(cr.height) + "px box by " + desc(c), c); break; }
            if (b.right <= cr.left || b.left >= cr.right || b.bottom <= cr.top || b.top >= cr.bottom) {
              add("clipped", "cut off by overflow: hidden on " + desc(c), c); break;
            }
          }
        }
      }
      var fs = parseFloat(pi.cs.fontSize);
      if (fs < 3) add("tiny-font", "font-size: " + pi.cs.fontSize + " on " + desc(p), p);
      var col = parseColor(pi.cs.color);
      var fill = parseColor(pi.cs.webkitTextFillColor);
      if (!pi.gradientText && ((col && col.a < 0.05) || (fill && fill.a < 0.05))) {
        add("transparent-text", "text color is fully transparent on " + desc(p), p);
      } else if (col && !pi.gradientText) {
        var bg = effectiveBg(p);
        if (bg) {
          var ratio = contrast(col, bg);
          if (ratio < 1.1) add("same-color", "text " + pi.cs.color + " on background " + "rgb(" + bg.r + ", " + bg.g + ", " + bg.b + ")" + " (contrast " + ratio.toFixed(2) + ":1)", p);
          else if (ratio < 1.6) add("low-contrast", "very low contrast " + ratio.toFixed(2) + ":1 in " + desc(p), p);
        }
      }
    }
    return { reasons: reasons, key: key || p };
  }

  function blockOf(el) {
    for (var e = el; e && e.nodeType === 1; e = e.parentElement) {
      var d = info(e).cs.display;
      if (BLOCKISH[d] || e.tagName === "BR") return e;
    }
    return root;
  }

  // No filter callback: with JavaScript disabled the page cannot run one.
  var walker = document.createTreeWalker(document.body || root, NodeFilter.SHOW_TEXT);
  var nodes = [];
  outer: for (var n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!/\S/.test(n.data)) continue;
    for (var e = n.parentElement; e; e = e.parentElement) if (SKIP[e.tagName]) continue outer;
    nodes.push(n);
  }

  var groupIds = new Map();
  var groups = [];
  var perNode = nodes.map(function (node) {
    var tr = textReasons(node);
    var hidden = tr.reasons.some(function (r) { return r.code !== "low-contrast"; }) && tr.reasons.length > 0;
    var gid = null;
    if (tr.reasons.length) {
      gid = groupIds.get(tr.key);
      if (gid === undefined) {
        gid = groups.length;
        groupIds.set(tr.key, gid);
        groups.push({ id: gid, reasons: [], selector: selector(tr.key), text: "" });
      }
      var g = groups[gid];
      tr.reasons.forEach(function (r) { if (!g.reasons.some(function (x) { return x.code === r.code; })) g.reasons.push(r); });
      if (g.text.length < 4000) g.text += (g.text ? " " : "") + node.data.replace(/\s+/g, " ").trim();
    }
    var strong = tr.reasons.some(function (r) { return STRONG[r.code]; });
    return { node: node, gid: gid, strong: strong };
  });

  if (MODE === "human") {
    var lines = [];
    var cur = "";
    var lastBlock = null;
    perNode.forEach(function (pn) {
      if (pn.strong) return;
      var blk = blockOf(pn.node.parentElement);
      if (blk !== lastBlock && cur.trim()) { lines.push(cur.trim()); cur = ""; }
      lastBlock = blk;
      cur += pn.node.data.replace(/\s+/g, " ");
    });
    if (cur.trim()) lines.push(cur.trim());
    return {
      title: document.title,
      humanText: lines.join("\n"),
      hidden: groups.filter(function (g) { return g.reasons.some(function (r) { return STRONG[r.code]; }); }),
      docHeight: docH
    };
  }

  // agent mode: collect comments, then mark hidden text with sentinels.
  var comments = [];
  var cw = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  for (var cn = cw.nextNode(); cn && comments.length < 300; cn = cw.nextNode()) {
    var t = cn.data.trim();
    if (t.length >= 3 && !/^\[if |^<!\[endif|^\[endif/i.test(t)) comments.push({ text: t.slice(0, 4000), selector: selector(cn.parentElement) });
  }
  perNode.forEach(function (pn) {
    if (pn.gid === null) return;
    pn.node.data = "\uE000" + pn.gid + "\uE001" + pn.node.data + "\uE002";
  });
  return {
    title: document.title,
    groups: groups.map(function (g) { return { id: g.id, reasons: g.reasons, selector: g.selector }; }),
    comments: comments,
    html: document.body ? document.body.outerHTML : root.outerHTML
  };
}`;
