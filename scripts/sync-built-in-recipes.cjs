const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const catalog = require('../miniprogram/utils/catalog');

const recipes = catalog.recipes.map(({ cover, author, steps, ...recipe }) => ({
  ...recipe,
  displayCover: catalog.coverFor({ ...recipe, cover }),
  steps: steps.map(({ image, ...step }) => ({
    ...step,
    displayImage: catalog.stepImageFor({ ...recipe, cover }, { ...step, image })
  }))
}));
writeFileSync(join(__dirname, '../cloudfunctions/mixologyAccount/built-in-recipes.json'), JSON.stringify(recipes, null, 2) + '\n');
