/** JSX runtime for bundled programs: plain elements without React's development checks, which cost a third of a frame. */
import React from 'react';

// React 18 keeps `ref` beside the properties, React 19 among them
const TYPE = React.createElement('a').$$typeof, apart = TYPE === Symbol.for('react.element');
export const Fragment = Symbol.for('react.fragment');
export const jsx = (type, props, key) => {
  let ref = null;
  if (apart && 'ref' in props) ({ref, ...props} = props);
  if (apart && type.defaultProps) props = {...type.defaultProps, ...Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined))};
  return {$$typeof: TYPE, type, key: key === undefined ? null : String(key), ref, props, _store: {}};
};
export {jsx as jsxs, jsx as jsxDEV};
