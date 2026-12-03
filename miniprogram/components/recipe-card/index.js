const nav = require('../../utils/nav');

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { recipe: Object, featured: Boolean },
  methods: {
    open() { nav.recipe(this.data.recipe.id); }
  }
});
