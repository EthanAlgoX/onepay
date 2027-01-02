import { createElement } from 'react';
import { checkout } from './frame.js';

export function OnePayCheckout(props) {
  return checkout(createElement, props);
}
