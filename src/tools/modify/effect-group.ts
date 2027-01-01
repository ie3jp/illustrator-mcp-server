/**
 * apply_effect / fade_object が共有する「専用グループ」の JSX。
 *
 * applyEffect は置き換えではなく重ねがけになり、効果を個別に消す API がない。既定のグラフィックスタイルを
 * 当てれば消えるが、テキストやグループに黒い線が付く。
 * 効果ごとに専用グループを 1 つ作ってそこに付ければ、入れ替えと削除ができ、対象の見た目にも触れない。
 * 専用グループはタグ（aiMcpFx=<種類>）で見分け、必ずいちばん外側に作る。aiMcpShadow=1 のグループ（ドロップシャドウ用。
 * 対象のすぐ外側にある前提）も同じ仲間として扱い、影と対象の間には割り込まない。
 */
export const EFFECT_GROUP_JSX = `
META_TAG_NAMES.shadow = "aiMcpShadow";
META_TAG_NAMES.fx = "aiMcpFx";
META_TAG_NAMES.fxargs = "aiMcpFxArgs";

function efMeta(obj, key) {
  try { if (obj.typename !== "GroupItem") return null; } catch(e) { return null; }
  return getItemMeta(obj, key);
}
// 目印がないと、後で入れ替えも削除もできない
function efMark(obj, key, value) {
  if (!setItemMeta(obj, key, value)) throw new Error("could not mark the effect group");
}
function efIsWrapper(obj) { return !!obj && (efMeta(obj, "fx") !== null || efMeta(obj, "shadow") === "1"); }

// 編集できない理由。編集できるなら空文字
function efBlocked(item) {
  if (isItemEffectivelyLocked(item)) return "locked, or in a locked group or layer";
  if (!isItemEffectivelyVisible(item)) return "hidden, or in a hidden group or layer";
  var clip = item.typename === "PathItem" ? item
    : (item.typename === "CompoundPathItem" && item.pathItems.length > 0 ? item.pathItems[0] : null);
  if (clip && clip.clipping === true) return "a clipping path; use its group instead";
  return "";
}

// 対象と、それを包む専用グループ（内側から外側の順）
function efChain(item) {
  while (efIsWrapper(item) && item.pageItems.length === 1) item = item.pageItems[0];
  var wrappers = [];
  var g = item.parent;
  while (efIsWrapper(g)) {
    if (g.pageItems.length !== 1) {
      throw new Error("Not changed: the effect group around this object now holds " + g.pageItems.length + " objects. Use ungroup_objects on it first (this also removes the effect): " + ensureUUID(g));
    }
    wrappers.push(g);
    g = g.parent;
  }
  return { core: item, wrappers: wrappers };
}

function efFind(chain, kind) {
  for (var i = 0; i < chain.wrappers.length; i++) if (efMeta(chain.wrappers[i], "fx") === kind) return chain.wrappers[i];
  return null;
}

function efDrop(group) {
  // 空になったグループは Illustrator が先に消していることがある
  try { if (group.pageItems.length === 0) group.remove(); } catch(e) {}
}

// target を新しい専用グループに入れる。描画モードは背景に届くようグループ側へ移す
function efWrap(target, kind, label) {
  var w = target.parent.groupItems.add();
  w.move(target, ElementPlacement.PLACEBEFORE);
  w.name = label;
  ensureUUID(w);
  try { efMark(w, "fx", kind); } catch(e) { efDrop(w); throw e; }
  target.move(w, ElementPlacement.PLACEATEND);
  if (target.blendingMode !== BlendModes.NORMAL) {
    w.blendingMode = target.blendingMode;
    target.blendingMode = BlendModes.NORMAL;
  }
  return w;
}

// 中身を元の階層へ戻して専用グループを消し、中身を返す
function efUnwrap(w) {
  var kid = w.pageItems[0];
  var blend = w.blendingMode;
  kid.move(w, ElementPlacement.PLACEBEFORE);
  if (blend !== BlendModes.NORMAL) kid.blendingMode = blend;
  efDrop(w);
  return kid;
}

// 各対象に効果を付ける・入れ替える・外す。put(w, 保存済みの設定) が専用グループに効果を付ける。
// グループを作り直した場合はそれを返す
function efRun(params, kind, label, removing, put, needsOld) {
  var groups = [], notFound = [], failed = [], done = [], replaced = 0;
  for (var n = 0; n < params.uuids.length; n++) {
    var id = params.uuids[n];
    var item = findItemByUUID(id);
    if (!item) { notFound.push(id); continue; }
    try {
      var blocked = efBlocked(item);
      if (blocked) throw new Error("Not changed: the object is " + blocked + ".");
      var chain = efChain(item);
      var old = efFind(chain, kind);
      if (!old && (removing || needsOld)) {
        throw new Error("Not changed: this tool has not added " + label.toLowerCase() + " to this object. Effects added in Illustrator itself have to be edited there (Appearance or Transparency panel).");
      }
      var saved = old ? efMeta(old, "fxargs") : null;
      var target = old ? efUnwrap(old) : (chain.wrappers.length > 0 ? chain.wrappers[chain.wrappers.length - 1] : chain.core);
      if (!removing) {
        var w = efWrap(target, kind, label);
        try { w = put(w, saved) || w; } catch (putErr) { try { efUnwrap(w); } catch (eU) {} throw putErr; }
        if (old) replaced++;
        groups.push({ uuid: ensureUUID(chain.core), effectGroupUuid: ensureUUID(w) });
      }
      done.push(chain.core);
    } catch (itemErr) {
      failed.push({ uuid: id, message: itemErr.message });
    }
  }
  var verified = [];
  for (var d = 0; d < done.length; d++) verified.push(verifyItemDefault(done[d]));
  return {
    success: notFound.length === 0 && failed.length === 0,
    action: params.action,
    changedCount: done.length,
    replacedCount: replaced,
    effectGroups: groups,
    notFound: notFound,
    failed: failed,
    verified: verified,
    coordinateSystem: "artboard-web"
  };
}
`;
