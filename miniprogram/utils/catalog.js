const discovery = require('./discovery');

const BASES = ['金酒', '朗姆', '伏特加', '龙舌兰', '威士忌', '白兰地', '利口酒', '其他', '无基酒'];
const TASTES = ['清爽', '酸', '甜', '苦', '果香', '草本', '气泡'];
const LEVELS = ['新手', '进阶', '熟练'];
const TIMES = ['5 分钟以内', '6–10 分钟', '10 分钟以上'];
const UNITS = ['mL', 'g', '块', '片', '颗', '滴', '适量'];

const covers = {
  citrus: '/assets/cocktails/citrus-highball.jpg',
  negroni: '/assets/cocktails/negroni.jpg',
  orange: '/assets/cocktails/negroni.jpg',
  fizz: '/assets/cocktails/gin-fizz.jpg'
};

function coverFor(recipe) {
  return recipe.cover || recipe.displayCover || covers[recipe.id] || '';
}

function stepImageFor(recipe, item) {
  if (item.image || item.displayImage) return item.image || item.displayImage;
  if (recipe.id === 'citrus' && item.id === 'mix') return '/assets/cocktails/citrus-pour.jpg';
  return coverFor(recipe);
}

const ingredient = (id, name, quantity, unit = 'mL', aliases = []) => ({ id, name, quantity, unit, aliases });
const step = (id, title, description, uses = [], seconds = 0) => ({ id, title, description, uses, seconds });
const use = (id, quantity) => ({ id, quantity });

const authors = {
  official: { id: 'official', name: '调酒实验室', avatar: '调', bio: '调酒实验室编辑团队的入门配方。' },
  alan: { id: 'alan', name: '阿岚', avatar: '岚', bio: '把风味记下来，把灵感分享出去。\n喜欢经典配方，也喜欢一点小变化。', followers: 268, following: 83 },
  lin: { id: 'lin', name: '林间', avatar: '林', tone: 'clay', bio: '周末在家调一杯，记录每次尝试。', followers: 76, following: 34 },
  wheat: { id: 'wheat', name: '小麦', avatar: '麦', tone: 'blue', bio: '喜欢果香和气泡。', followers: 48, following: 21 }
};

const recipes = [
  {
    id: 'citrus', name: '柑橘气泡', english: 'CITRUS HIGHBALL', author: 'official', art: 'citrus',
    intro: '明亮的柠檬香与细腻气泡，把第一杯做得清爽、简单。', base: '金酒', tastes: ['清爽', '果香', '气泡'],
    level: '新手', active: 3, time: 5, version: 'V1', popularity: 160, newest: 1, featured: true,
    ingredients: [
      ingredient('gin', '金酒', 30, 'mL', ['gin', '琴酒']), ingredient('lemon', '柠檬汁', 20, 'mL', ['柠檬']),
      ingredient('syrup', '糖浆', 10), ingredient('soda', '苏打水', 60, 'mL', ['气泡水']),
      ingredient('slice', '柠檬片', 1, '片'), ingredient('ice', '冰块', null, '适量')
    ],
    tools: ['量杯', '搅拌勺', '高球杯'],
    steps: [
      step('ice', '杯中加入适量冰块', '把高球杯放稳，加入足量冰块，让杯壁冷却。', [use('ice')]),
      step('mix', '加入基酒、果汁与糖浆', '按用量倒入杯中。然后用搅拌勺轻轻搅拌，让风味均匀融合。', [use('gin', 30), use('lemon', 20), use('syrup', 10)], 10),
      step('soda', '加入苏打水，轻轻搅拌', '沿杯壁缓缓倒入苏打水，轻轻提拉搅拌勺两次，保留气泡。', [use('soda', 60)]),
      step('finish', '放上柠檬片装饰', '将柠檬片放到杯口或贴在杯壁，完成调饮。', [use('slice', 1)])
    ]
  },
  {
    id: 'negroni', name: '经典尼格罗尼', english: 'NEGRONI', author: 'official', art: 'amber',
    intro: '苦甜交织的经典结构，用相等比例找到风味平衡。', base: '金酒', tastes: ['苦', '草本', '果香'],
    level: '新手', active: 3, time: 5, version: 'V1', popularity: 153, newest: 2, featured: true,
    ingredients: [ingredient('gin', '金酒', 30), ingredient('bitters', '金巴利', 30), ingredient('vermouth', '甜味美思', 30), ingredient('peel', '橙皮', 1, '片'), ingredient('ice', '冰块', null, '适量')],
    tools: ['量杯', '搅拌勺', '古典杯'],
    steps: [
      step('ice', '准备冰杯', '在古典杯中放入大冰块，等杯壁稍微冷却。', [use('ice')]),
      step('stir', '加入三种酒并搅拌', '按用量倒入金酒、金巴利和甜味美思，缓慢搅拌降温。', [use('gin', 30), use('bitters', 30), use('vermouth', 30)], 20),
      step('peel', '挤出橙皮香气', '将橙皮朝向杯口轻折，挤出香气后放入杯中。', [use('peel', 1)])
    ]
  },
  {
    id: 'orange', name: '橙香尼格罗尼', english: 'ORANGE NEGRONI', author: 'official', art: 'amber',
    intro: '给周末一点橙色的灵感。橙皮香气衬托苦甜酒体。', base: '金酒', tastes: ['苦', '果香'],
    level: '进阶', active: 4, time: 5, version: 'V1', popularity: 128, newest: 3, featured: true,
    ingredients: [ingredient('gin', '金酒', 25), ingredient('bitters', '金巴利', 25), ingredient('vermouth', '甜味美思', 25), ingredient('orange', '橙汁', 10), ingredient('peel', '橙皮', 1, '片'), ingredient('ice', '冰块', null, '适量')],
    tools: ['古典杯', '量杯', '搅拌勺'],
    steps: [
      step('ice', '用冰块降温', '将冰块放入古典杯中，稍作冰镇。', [use('ice')]),
      step('stir', '搅拌调和', '倒入金酒、金巴利、甜味美思和橙汁，搅拌到杯壁变冷。', [use('gin', 25), use('bitters', 25), use('vermouth', 25), use('orange', 10)], 15),
      step('peel', '装饰橙皮', '轻捏橙皮释放香气，再放进杯中。', [use('peel', 1)])
    ]
  },
  {
    id: 'fizz', name: '柠檬金酒气泡', english: 'GIN FIZZ', author: 'official', art: 'lime',
    intro: '简单的柠檬、金酒和苏打水，做一杯清爽长饮。', base: '金酒', tastes: ['清爽', '酸', '气泡'],
    level: '新手', active: 4, time: 5, version: 'V1', popularity: 115, newest: 4, featured: true,
    ingredients: [ingredient('gin', '金酒', 40), ingredient('lemon', '柠檬汁', 25, 'mL', ['柠檬']), ingredient('syrup', '糖浆', 15), ingredient('soda', '苏打水', 70, 'mL', ['气泡水']), ingredient('ice', '冰块', null, '适量')],
    tools: ['摇壶', '量杯', '高球杯'],
    steps: [
      step('shake', '摇匀基酒与果汁', '摇壶内放入冰块、金酒、柠檬汁和糖浆，摇匀降温。', [use('ice'), use('gin', 40), use('lemon', 25), use('syrup', 15)], 10),
      step('top', '滤入高球杯并加苏打', '滤入高球杯，沿杯壁注入苏打水后即可。', [use('soda', 70)])
    ]
  },
  {
    id: 'grapefruit', name: '柚子微风', english: 'GRAPEFRUIT SPRITZ', author: 'official', art: 'plum',
    intro: '西柚、蜂蜜与清凉气泡。', base: '无基酒', tastes: ['清爽', '果香', '甜'],
    level: '新手', active: 3, time: 4, version: 'V1', popularity: 82, newest: 5, featured: true,
    ingredients: [ingredient('juice', '西柚汁', 50, 'mL', ['柚子']), ingredient('honey', '蜂蜜', 10), ingredient('soda', '苏打水', 80, 'mL', ['气泡水']), ingredient('ice', '冰块', null, '适量')],
    tools: ['量杯', '高球杯', '搅拌勺'],
    steps: [
      step('stir', '混合西柚汁和蜂蜜', '把西柚汁与蜂蜜倒入杯中，搅拌至蜂蜜散开。', [use('juice', 50), use('honey', 10)], 10),
      step('finish', '加冰与苏打水', '加入冰块，再用苏打水补满。', [use('ice'), use('soda', 80)])
    ]
  },
  ...discovery.recipes
];

const notifications = [
  { id: 'n1', category: '系统', title: '欢迎来到调酒实验室', summary: '从一份配方，找到自己的风味。', body: '可以先试试材料简单的柑橘气泡。每份配方都有材料用量、工具和操作步骤。', time: '今天 20:32', recipeId: 'citrus', icon: 'check' },
  { id: 'n2', category: '社区互动', title: '林间分享了制作心得', summary: '“我加了一点柠檬片，风味更清楚。”', body: '林间在柑橘气泡的交流区分享了他的制作心得。', time: '今天 18:36', recipeId: 'citrus', icon: 'chat' },
  { id: 'n3', category: '用户关系', title: '阿岚关注了你', summary: '从共同兴趣，认识新的创作者。', body: '去创作者主页看看阿岚分享的配方。', time: '昨天', authorId: 'alan', icon: 'user' }
];

const threads = [
  { id: 'alan', time: '20:42', unread: 2, messages: [{ id: 'm1', text: '看到你也喜欢清爽口味，最近在试哪一款配方？' }, { id: 'm2', text: '刚开始学调酒，有适合新手的配方推荐吗？', own: true }, { id: 'm3', text: '当然可以，先从清爽一点的配方开始。' }, { id: 'm4', recipeId: 'citrus' }] },
  { id: 'lin', time: '昨天', unread: 0, messages: [{ id: 'm5', text: '周末做了一次柠檬气泡！' }] },
  { id: 'wheat', time: '周五', unread: 0, messages: [{ id: 'm6', text: '谢谢你的配方，步骤很清楚。' }] }
];

function authorFor(id, profile) {
  if (id === 'me') return { id, name: profile.name, avatar: profile.name[0], tone: 'clay', bio: profile.bio, avatarImage: profile.avatar };
  return authors[id] || authors.official;
}

function decorate(recipe, profile) {
  const author = recipe.creator || authorFor(recipe.author, profile);
  return { ...recipe, authorName: author.name, flavor: recipe.tastes.join(' · '), displayCover: coverFor(recipe) };
}

function amount(material, servings, quantity = material.quantity) {
  return material.unit === '适量' ? '适量' : `${Number((quantity * servings).toFixed(1))} ${material.unit}`;
}

function materialsFor(recipe, servings) {
  return recipe.ingredients.map(item => ({ ...item, amount: amount(item, servings) }));
}

function usagesFor(recipe, step, servings) {
  return step.uses.flatMap(usage => {
    const material = recipe.ingredients.find(item => item.id === usage.id);
    return material ? [{ name: material.name, amount: amount(material, servings, usage.quantity) }] : [];
  });
}

function searchRecipes(recipes, query, filters = {}) {
  const term = query.trim().toLowerCase();
  return recipes.filter(recipe => {
    const words = [recipe.name, recipe.english || '', ...recipe.ingredients.flatMap(item => [item.name, ...(item.aliases || [])])];
    const duration = recipe.time <= 5 ? TIMES[0] : recipe.time <= 10 ? TIMES[1] : TIMES[2];
    const dimensions = { base: [recipe.base], taste: recipe.tastes, level: [recipe.level], time: [duration] };
    return words.some(word => word.toLowerCase().includes(term)) &&
      Object.keys(dimensions).every(key => !filters[key]?.length || filters[key].some(value => dimensions[key].includes(value)));
  });
}

module.exports = { BASES, TASTES, LEVELS, TIMES, UNITS, recipes, authors, notifications, threads, authorFor, decorate, coverFor, stepImageFor, amount, materialsFor, usagesFor, searchRecipes };
