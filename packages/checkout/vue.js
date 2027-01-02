import { defineComponent, h } from 'vue';
import { checkout } from './frame.js';

export const OnePayCheckout = defineComponent({
  name: 'OnePayCheckout',
  inheritAttrs: false,
  props: ['link', 'origin'],
  setup(props) {
    return () => checkout(h, props);
  },
});
