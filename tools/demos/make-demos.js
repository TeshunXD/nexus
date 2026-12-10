// Generates the three demo .sb3 games shipped with the launcher.
// Usage: node tools/demos/make-demos.js
// Not needed for your own games: export those from Scratch/TurboWarp and use `npm run add-game`.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const os = require('os');

const OUT = path.join(__dirname, '..', '..', 'app', 'games');

// ---------- tiny block DSL ----------
let uid = 0;
const nid = () => 'b' + (++uid).toString(36);
const B = (opcode, opts = {}) => ({ opcode, ...opts });
const num = (v) => ({ lit: [4, String(v)] });
const txt = (v) => ({ lit: [10, String(v)] });
const ang = (v) => ({ lit: [8, String(v)] });
const menu = (opcode, field, value) => ({ menu: { opcode, field, value } });

function compile(scripts) {
  const blocks = {};
  const add = (node, parent, topLevel, x, y) => {
    const id = nid();
    const block = {
      opcode: node.opcode, next: null, parent, inputs: {}, fields: {},
      shadow: false, topLevel: !!topLevel,
    };
    if (topLevel) { block.x = x; block.y = y; }
    if (node.mutation) block.mutation = node.mutation;
    for (const [k, v] of Object.entries(node.fields || {})) block.fields[k] = v;
    blocks[id] = block;
    for (const [k, v] of Object.entries(node.inputs || {})) {
      if (Array.isArray(v)) { // substack
        block.inputs[k] = [2, chain(v, id)];
      } else if (v.lit) {
        block.inputs[k] = [1, v.lit];
      } else if (v.menu) {
        const mid = nid();
        blocks[mid] = { opcode: v.menu.opcode, next: null, parent: id, inputs: {},
          fields: { [v.menu.field]: [v.menu.value, null] }, shadow: true, topLevel: false };
        block.inputs[k] = [1, mid];
      } else if (v.bool) {
        block.inputs[k] = [2, add(v.bool, id)];
      } else if (v.varRef) {
        block.inputs[k] = [3, [12, v.varRef[0], v.varRef[1]], [10, '']];
      } else { // reporter
        block.inputs[k] = [3, add(v, id), [4, '0']];
      }
    }
    return id;
  };
  const chain = (nodes, parent, topLevel, x, y) => {
    let first = null, prev = null;
    nodes.forEach((n, i) => {
      const id = add(n, prev || parent, topLevel && i === 0, x, y);
      if (prev) blocks[prev].next = id; else first = id;
      prev = id;
    });
    return first;
  };
  scripts.forEach((s, i) => chain(s, null, true, 40, 40 + i * 320));
  return blocks;
}

const bool = (n) => ({ bool: n });
const key = (k) => bool(B('sensing_keypressed', { inputs: { KEY_OPTION: menu('sensing_keyoptions', 'KEY_OPTION', k) } }));
const touching = (name) => bool(B('sensing_touchingobject', { inputs: { TOUCHINGOBJECTMENU: menu('sensing_touchingobjectmenu', 'TOUCHINGOBJECTMENU', name) } }));
const If = (cond, sub) => B('control_if', { inputs: { CONDITION: cond, SUBSTACK: sub } });
const forever = (sub) => B('control_forever', { inputs: { SUBSTACK: sub } });
const flag = () => B('event_whenflagclicked');
const rand = (a, b) => B('operator_random', { inputs: { FROM: num(a), TO: num(b) } });
const gotoXY = (x, y) => B('motion_gotoxy', { inputs: { X: typeof x === 'object' ? x : num(x), Y: typeof y === 'object' ? y : num(y) } });
const lt = (a, b) => bool(B('operator_lt', { inputs: { OPERAND1: a, OPERAND2: b } }));
const setVar = (name, id, v) => B('data_setvariableto', { fields: { VARIABLE: [name, id] }, inputs: { VALUE: txt(v) } });
const changeVar = (name, id, v) => B('data_changevariableby', { fields: { VARIABLE: [name, id] }, inputs: { VALUE: num(v) } });
const varRep = (name, id) => ({ varRef: [name, id] });
const say = (m, secs) => secs
  ? B('looks_sayforsecs', { inputs: { MESSAGE: txt(m), SECS: num(secs) } })
  : B('looks_say', { inputs: { MESSAGE: txt(m) } });
const stopAll = () => B('control_stop', { fields: { STOP_OPTION: ['all', null] }, mutation: { tagName: 'mutation', children: [], hasnext: 'false' } });

// ---------- assets ----------
function asset(name, svg, cx, cy) {
  const md5 = crypto.createHash('md5').update(svg).digest('hex');
  return { name, dataFormat: 'svg', assetId: md5, md5ext: md5 + '.svg', rotationCenterX: cx, rotationCenterY: cy, svg };
}
const spaceBackdrop = (c1, c2, seed) => {
  let s = seed; const r = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  let stars = '';
  for (let i = 0; i < 70; i++) stars += `<circle cx="${(r() * 480).toFixed(1)}" cy="${(r() * 360).toFixed(1)}" r="${(r() * 1.6 + 0.3).toFixed(2)}" fill="#fff" opacity="${(r() * 0.7 + 0.2).toFixed(2)}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="480" height="360" fill="url(#g)"/>${stars}</svg>`;
};

function target(o) {
  return {
    isStage: false, name: o.name, variables: o.variables || {}, lists: {}, broadcasts: {},
    blocks: compile(o.scripts || []), comments: {}, currentCostume: 0,
    costumes: o.costumes.map(({ svg, ...c }) => c), sounds: [], volume: 100,
    layerOrder: o.layer || 1, visible: o.visible !== false, x: o.x || 0, y: o.y || 0, size: 100,
    direction: o.direction || 90, draggable: false, rotationStyle: o.rotationStyle || 'all around',
  };
}
function stage(o) {
  return {
    isStage: true, name: 'Stage', variables: o.variables || {}, lists: {}, broadcasts: {},
    blocks: compile(o.scripts || []), comments: {}, currentCostume: 0,
    costumes: o.costumes.map(({ svg, ...c }) => c), sounds: [], volume: 100, layerOrder: 0,
    tempo: 60, videoTransparency: 50, videoState: 'on', textToSpeechLanguage: null,
  };
}

function writeSb3(file, project, assets) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb3-'));
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project));
  for (const a of assets) fs.writeFileSync(path.join(dir, a.md5ext), a.svg);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.unlinkSync(file);
  execFileSync('zip', ['-q', '-X', '-j', file, ...fs.readdirSync(dir).map((f) => path.join(dir, f))]);
  fs.rmSync(dir, { recursive: true });
}
const monitor = (id, name, x, y) => ({ id, mode: 'large', opcode: 'data_variable', params: { VARIABLE: name },
  spriteName: null, value: 0, width: 0, height: 0, x, y, visible: true, sliderMin: 0, sliderMax: 100, isDiscrete: true });
const meta = { semver: '3.0.0', vm: '0.2.0', agent: 'TeshunXD launcher demo generator' };

// ---------- Game 1: Star Catcher ----------
{
  const SCORE = 'vScore';
  const bg = asset('space', spaceBackdrop('#0b1033', '#3a1858', 7), 240, 180);
  const basket = asset('basket', `<svg xmlns="http://www.w3.org/2000/svg" width="90" height="44"><path d="M4 6h82l-10 34H14z" fill="#ff8a3d" stroke="#fff3" stroke-width="3"/><path d="M4 6h82" stroke="#ffd166" stroke-width="7" stroke-linecap="round"/><path d="M24 10l4 28M45 10v28M66 10l-4 28" stroke="#c4561d" stroke-width="3"/></svg>`, 45, 22);
  const star = asset('star', `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44"><path d="M22 2l6 13 14 2-10 10 3 14-13-7-13 7 3-14L2 17l14-2z" fill="#ffe14d" stroke="#fff6b0" stroke-width="2" stroke-linejoin="round"/></svg>`, 22, 22);
  const project = {
    targets: [
      stage({ costumes: [bg], variables: { [SCORE]: ['score', 0] } }),
      target({ name: 'Basket', costumes: [basket], y: -150, rotationStyle: "don't rotate", scripts: [[
        flag(), gotoXY(0, -150),
        forever([
          If(key('right arrow'), [B('motion_changexby', { inputs: { DX: num(9) } })]),
          If(key('left arrow'), [B('motion_changexby', { inputs: { DX: num(-9) } })]),
          If(key('d'), [B('motion_changexby', { inputs: { DX: num(9) } })]),
          If(key('a'), [B('motion_changexby', { inputs: { DX: num(-9) } })]),
        ]),
      ]] }),
      target({ name: 'Star', layer: 2, costumes: [star], y: 180, scripts: [[
        flag(), setVar('score', SCORE, 0), gotoXY(rand(-220, 220), 180),
        forever([
          B('motion_changeyby', { inputs: { DY: B('operator_subtract', { inputs: { NUM1: num(-4), NUM2: B('operator_divide', { inputs: { NUM1: varRep('score', SCORE), NUM2: num(3) } }) } }) } }),
          B('motion_turnright', { inputs: { DEGREES: num(4) } }),
          If(touching('Basket'), [changeVar('score', SCORE, 1), gotoXY(rand(-220, 220), 180)]),
          If(lt(B('motion_yposition'), num(-170)), [say('Missed! Final score shown top-left', 0), stopAll()]),
        ]),
      ]] }),
    ],
    monitors: [monitor(SCORE, 'score', 8, 8)], extensions: [], meta,
  };
  writeSb3(path.join(OUT, 'star-catcher', 'game.sb3'), project, [bg, basket, star]);
}

// ---------- Game 2: Neon Bounce ----------
{
  const SCORE = 'vHits';
  const bg = asset('grid', `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#07060f"/>${Array.from({ length: 13 }, (_, i) => `<path d="M${i * 40} 0v360" stroke="#ff2bd6" stroke-opacity=".18"/>`).join('')}${Array.from({ length: 10 }, (_, i) => `<path d="M0 ${i * 40}h480" stroke="#2bf3ff" stroke-opacity=".14"/>`).join('')}</svg>`, 240, 180);
  const ball = asset('ball', `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><circle cx="14" cy="14" r="11" fill="#2bf3ff" stroke="#e8feff" stroke-width="3"/></svg>`, 14, 14);
  const paddle = asset('paddle', `<svg xmlns="http://www.w3.org/2000/svg" width="110" height="18"><rect x="2" y="2" width="106" height="14" rx="7" fill="#ff2bd6" stroke="#ffd1f6" stroke-width="3"/></svg>`, 55, 9);
  const project = {
    targets: [
      stage({ costumes: [bg], variables: { [SCORE]: ['hits', 0] } }),
      target({ name: 'Paddle', costumes: [paddle], y: -150, rotationStyle: "don't rotate", scripts: [[
        flag(), forever([gotoXY(B('sensing_mousex'), -150)]),
      ]] }),
      target({ name: 'Ball', layer: 2, costumes: [ball], scripts: [[
        flag(), setVar('hits', SCORE, 0), gotoXY(0, 60),
        B('motion_pointindirection', { inputs: { DIRECTION: ang(150) } }),
        forever([
          B('motion_movesteps', { inputs: { STEPS: B('operator_add', { inputs: { NUM1: num(7), NUM2: B('operator_divide', { inputs: { NUM1: varRep('hits', SCORE), NUM2: num(2) } }) } }) } }),
          B('motion_ifonedgebounce'),
          If(touching('Paddle'), [
            B('motion_pointindirection', { inputs: { DIRECTION: B('operator_add', { inputs: { NUM1: B('operator_subtract', { inputs: { NUM1: num(180), NUM2: B('motion_direction') } }), NUM2: rand(-15, 15) } }) } }),
            B('motion_changeyby', { inputs: { DY: num(12) } }),
            changeVar('hits', SCORE, 1),
          ]),
          If(lt(B('motion_yposition'), num(-165)), [say('GAME OVER', 0), stopAll()]),
        ]),
      ]] }),
    ],
    monitors: [monitor(SCORE, 'hits', 8, 8)], extensions: [], meta,
  };
  writeSb3(path.join(OUT, 'neon-bounce', 'game.sb3'), project, [bg, ball, paddle]);
}

// ---------- Game 3: Cosmic Painter ----------
{
  const bg = asset('void', spaceBackdrop('#02010a', '#0d1b3d', 42), 240, 180);
  const brush = asset('brush', `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="8" fill="#fff" stroke="#9fd3ff" stroke-width="3"/></svg>`, 10, 10);
  const project = {
    targets: [
      stage({ costumes: [bg] }),
      target({ name: 'Brush', costumes: [brush], scripts: [
        [
          flag(), B('pen_clear'),
          B('pen_setPenSizeTo', { inputs: { SIZE: num(6) } }),
          B('pen_setPenColorParamTo', { inputs: { COLOR_PARAM: menu('pen_menu_colorParam', 'colorParam', 'saturation'), VALUE: num(90) } }),
          B('pen_penDown'),
          forever([
            B('motion_glidesecstoxy', { inputs: { SECS: num(0.08), X: B('sensing_mousex'), Y: B('sensing_mousey') } }),
            B('pen_changePenColorParamBy', { inputs: { COLOR_PARAM: menu('pen_menu_colorParam', 'colorParam', 'color'), VALUE: num(1.5) } }),
            If(bool(B('sensing_mousedown')), [B('pen_changePenSizeBy', { inputs: { SIZE: num(0.6) } })]),
            If(key('space'), [B('pen_clear'), B('pen_setPenSizeTo', { inputs: { SIZE: num(6) } })]),
          ]),
        ],
      ] }),
    ],
    monitors: [], extensions: ['pen'], meta,
  };
  writeSb3(path.join(OUT, 'cosmic-painter', 'game.sb3'), project, [bg, brush]);
}

console.log('Demo projects written to', OUT);
