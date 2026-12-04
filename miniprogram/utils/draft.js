const catalog = require('./catalog');
const store = require('./store');

function newMaterial() { return { id: store.id(), name: '', quantity: '', unit: 'mL' }; }
function newStep() { return { id: store.id(), title: '', description: '', uses: [], seconds: '', image: '' }; }
function nextVersion(version) { return 'V' + (Number(String(version || '').slice(1)) + 1); }
function create(recipe) {
  const content = recipe ? store.clone(recipe) : {
    name: '', intro: '', cover: '', base: '金酒', tastes: [], level: '新手',
    time: 5, active: 3, ingredients: [newMaterial()], tools: [], steps: [newStep()]
  };
  return {
    ...content, id: store.id(), recipeId: recipe?.id || '', author: 'me', art: content.art || 'citrus',
    status: 'draft', authorized: false, version: nextVersion(recipe?.version)
  };
}

function tenths(value, limit, integer = false) {
  const text = String(value).trim();
  if (!(integer ? /^\d+$/.test(text) : /^\d+(\.\d)?$/.test(text))) return null;
  const [whole, fractional = '0'] = text.split('.');
  const result = Number(whole) * 10 + Number(fractional);
  return result >= 1 && result <= limit * 10 ? result : null;
}

function validate(draft, forPreview) {
  const error = (part, text) => ({ part, text });
  if (draft.name.trim().length < 2 || draft.name.trim().length > 30) return error(0, '配方名称需要 2–30 个字');
  if (!draft.cover && !draft.builtIn && !forPreview) return error(0, '请为配方添加封面');
  if (!draft.tastes.length && !forPreview) return error(0, '请至少选择一种口味');
  const time = Number(draft.time);
  const active = Number(draft.active);
  if (!Number.isInteger(time) || time < 1 || time > 240 || !Number.isInteger(active) || !active || active > time) return error(0, '请填写有效的操作时间和总用时');
  if (!draft.ingredients.length || draft.ingredients.length > 30) return error(1, '请添加 1–30 行材料');
  if (!draft.tools.length || draft.tools.length > 10 || draft.tools.some(tool => tool.length > 30)) return error(1, '请填写 1–10 项所需工具');
  if (!draft.steps.length || draft.steps.length > 20) return error(2, '请添加 1–20 个步骤');
  const totals = {};
  const expected = {};

  for (const ingredient of draft.ingredients) {
    if (!ingredient.name.trim() || ingredient.name.trim().length > 30) return error(1, '请填写有效的材料名称');
    if (ingredient.unit === '适量') { expected[ingredient.id] = 1; continue; }
    const quantity = tenths(ingredient.quantity, 5000, !['mL', 'g'].includes(ingredient.unit));
    if (quantity === null) return error(1, `请检查「${ingredient.name}」的数量与单位`);
    expected[ingredient.id] = quantity;
  }

  let totalSeconds = 0;
  for (const [index, step] of draft.steps.entries()) {
    if (!step.title.trim() || step.description.trim().length < 5) return error(2, `请补全第 ${index + 1} 步的标题与说明`);
    const seconds = Number(step.seconds || 0);
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > 3600) return error(2, `请检查第 ${index + 1} 步的计时秒数`);
    totalSeconds += seconds;
    for (const use of step.uses) {
      const material = draft.ingredients.find(item => item.id === use.id);
      if (!material) return error(2, '步骤引用的材料不存在');
      if (material.unit === '适量') { totals[use.id] = 1; continue; }
      const quantity = tenths(use.quantity, 5000, !['mL', 'g'].includes(material.unit));
      if (quantity === null) return error(2, `请填写第 ${index + 1} 步中「${material.name}」的用量`);
      totals[use.id] = (totals[use.id] || 0) + quantity;
    }
  }

  if (totalSeconds > time * 60) return error(2, '步骤计时合计超过预计总耗时');
  const mismatch = draft.ingredients.find(item => totals[item.id] !== expected[item.id]);
  if (mismatch) return error(2, `请核对「${mismatch.name}」在各步骤中的用量`);
  if (!forPreview && !draft.authorized) return error(2, '请确认你有权使用这些图文');
  return null;
}

function viewOf(draft) {
  return draft.steps.map(step => ({
    ...step,
    allocations: draft.ingredients.map(ingredient => {
      const use = step.uses.find(item => item.id === ingredient.id);
      return { ...ingredient, used: !!use, stepAmount: use?.quantity ?? '' };
    })
  }));
}

function splitTools(value) {
  return [...new Set(value.split(/[、，,\n]/).map(tool => tool.trim()).filter(Boolean))];
}

module.exports = { newMaterial, newStep, nextVersion, create, validate, viewOf, splitTools, units: catalog.UNITS };
