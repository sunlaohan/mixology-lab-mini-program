Component({
  properties: {
    layout: { type: String, value: 'list' },
    light: Boolean
  },
  data: { rows: [1, 2, 3], cards: [1, 2, 3, 4] }
});
