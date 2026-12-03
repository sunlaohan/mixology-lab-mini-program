const catalogImage = file => '/assets/discovery/' + file + '.jpg';

const recommendations = [
  { recipeId: 'citrus', name: '柑橘\n暮光', english: 'CITRUS DUSK', image: catalogImage('banner-citrus') },
  { recipeId: 'whiskey-sour', name: '威士\n忌酸', english: 'WHISKEY SOUR', image: catalogImage('banner-whiskey'), shade: .3 },
  { recipeId: 'negroni', name: '尼格\n罗尼', english: 'NEGRONI', image: catalogImage('banner-long-island'), shade: .81 },
  { recipeId: 'long-island', name: '长岛\n冰茶', english: 'LONG ISLAND ICED TEA', image: catalogImage('banner-negroni'), shade: .3 },
  { recipeId: 'penicillin', name: '盘尼\n西林', english: 'PENICILLIN', image: catalogImage('banner-penicillin'), shade: .3 }
];

const entries = [
  {
    id: 'dark-cherry', name: '暗夜樱桃', english: 'DARK CHERRY', file: 'card-cherry',
    base: '威士忌', tastes: ['苦', '果香'], intro: '黑麦威士忌、甜味美思和一颗樱桃。',
    amounts: [['黑麦威士忌', 45], ['甜味美思', 20], ['芳香苦精', 2, '滴']], method: 'stir',
    garnish: ['糖渍樱桃', 1, '颗']
  },
  {
    id: 'blue-hour', name: '蓝夜青柠', english: 'BLUE HOUR', file: 'card-blue',
    base: '金酒', tastes: ['酸', '果香'], intro: '蓝橙利口酒和青柠带来的果香酸调。',
    amounts: [['金酒', 35], ['蓝橙利口酒', 15], ['青柠汁', 20], ['糖浆', 8]], method: 'shake'
  },
  {
    id: 'honey-old-fashioned', name: '蜂蜜古典', english: 'HONEY OLD FASHIONED', file: 'card-gold',
    base: '威士忌', tastes: ['甜', '苦'], intro: '波本威士忌与蜂蜜糖浆的温润搭配。',
    amounts: [['波本威士忌', 45], ['蜂蜜糖浆', 8], ['芳香苦精', 2, '滴']], method: 'stir'
  },
  {
    id: 'mint-lime', name: '薄荷青柠', english: 'MINT & LIME', file: 'card-white',
    base: '朗姆', tastes: ['清爽', '酸', '草本'], intro: '白朗姆、青柠和薄荷组成清爽酸调。',
    amounts: [['白朗姆', 40], ['青柠汁', 25], ['糖浆', 15]], method: 'shake',
    garnish: ['薄荷叶', 3, '片']
  },
  {
    id: 'berry-spark', name: '红莓气泡', english: 'BERRY SPARK', file: 'card-red',
    base: '无基酒', tastes: ['果香', '酸', '气泡'], intro: '酸甜蔓越莓配上绵密的苏打气泡。',
    amounts: [['蔓越莓汁', 55], ['柠檬汁', 10], ['糖浆', 8]], method: 'build', finish: ['苏打水', 65]
  },
  {
    id: 'midnight-coffee', name: '午夜咖啡', english: 'MIDNIGHT COFFEE', file: 'card-night',
    base: '伏特加', tastes: ['苦', '甜'], intro: '浓缩咖啡和咖啡利口酒带来饱满香气。',
    amounts: [['伏特加', 35], ['咖啡利口酒', 20], ['浓缩咖啡', 25]], method: 'shake'
  },
  {
    id: 'whiskey-sour', name: '威士忌酸', english: 'WHISKEY SOUR', file: 'banner-whiskey',
    base: '威士忌', tastes: ['酸', '甜'], intro: '以柠檬和糖浆衬出波本的橡木香。',
    amounts: [['波本威士忌', 45], ['柠檬汁', 25], ['糖浆', 15]], method: 'shake'
  },
  {
    id: 'long-island', name: '长岛冰茶', english: 'LONG ISLAND ICED TEA', file: 'banner-long-island',
    base: '其他', tastes: ['酸', '甜', '气泡'], intro: '多种基酒与柑橘拼配，最后用可乐补足气泡。',
    amounts: [['伏特加', 12], ['白朗姆', 12], ['金酒', 12], ['龙舌兰', 12], ['橙味利口酒', 12], ['柠檬汁', 25], ['糖浆', 15]],
    method: 'build', finish: ['可乐', 45]
  },
  {
    id: 'penicillin', name: '盘尼西林', english: 'PENICILLIN', file: 'banner-penicillin',
    base: '威士忌', tastes: ['酸', '甜'], intro: '柠檬、蜂蜜生姜糖浆和一层泥煤威士忌。',
    amounts: [['调和苏格兰威士忌', 45], ['柠檬汁', 20], ['蜂蜜生姜糖浆', 18]], method: 'shake',
    finish: ['泥煤苏格兰威士忌', 8]
  }
];

const mixing = {
  shake: ['加冰摇匀', '把材料倒入摇壶，加冰摇匀至壶壁变凉。滤入准备好的杯中。'],
  stir: ['加冰搅拌', '把材料倒入搅拌杯，加冰搅拌至冰凉，滤入杯中。'],
  build: ['杯中调和', '在杯中放入冰块，按用量倒入材料，轻轻搅拌。']
};

function buildRecipe({ file, amounts, method, finish, garnish, ...entry }, index) {
  const convert = ([name, quantity, unit = 'mL'], position) => ({ id: 'material-' + position, name, quantity, unit });
  const use = ({ id, quantity }) => ({ id, quantity });
  const main = amounts.map(convert);
  const ice = { id: 'ice', name: '冰块', quantity: null, unit: '适量' };
  const ingredients = [...main, ice];
  const [title, description] = mixing[method];
  const steps = [{ id: 'mix', title, description, seconds: method === 'build' ? 0 : 15, uses: [...main, ice].map(use) }];
  if (finish) {
    const extra = convert(finish, ingredients.length);
    ingredients.push(extra);
    steps.push({ id: 'finish', title: '补入' + extra.name, description: '沿杯壁缓缓倒入，保留层次。', uses: [use(extra)] });
  }
  if (garnish) {
    const extra = convert(garnish, ingredients.length);
    ingredients.push(extra);
    steps.push({ id: 'garnish', title: '完成装饰', description: '把装饰放在饮品上，完成调酒。', uses: [use(extra)] });
  }
  const tools = method === 'shake' ? ['量杯', '摇壶', '滤冰器'] : ['量杯', '搅拌勺'];
  return {
    ...entry, cover: catalogImage(file), author: 'official', art: 'amber', active: 4, time: 5, level: '进阶',
    ingredients, steps, tools, version: 'V1', popularity: 0, newest: 20 - index, featured: true, discovery: index < 6
  };
}

const recipes = entries.map(buildRecipe);
const filters = [
  { key: 'base', title: '主基酒', options: ['金酒', '朗姆', '伏特加', '龙舌兰', '威士忌', '白兰地', '利口酒', '无基酒', '其他'] },
  { key: 'taste', title: '口味', options: ['酸', '甜', '苦', '果香', '气泡', '草本'] },
  { key: 'level', title: '难度', options: ['新手', '进阶', '熟练'] },
  { key: 'time', title: '制作时长', options: ['5 分钟以内', '6–10 分钟', '10 分钟以上'] }
];

module.exports = { recipes, recommendations, filters, catalogImage };
