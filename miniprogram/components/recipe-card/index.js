const nav = require('../../utils/nav');

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { recipe: Object, featured: Boolean, discovery: Boolean, saved: Boolean },
  methods: {
    open() { nav.recipe(this.data.recipe.id); },
    favorite() { this.triggerEvent('favorite', { id: this.data.recipe.id }); }
  }
});
