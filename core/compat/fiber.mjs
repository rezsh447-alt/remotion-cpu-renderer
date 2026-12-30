/** Stands for its-fine, which looks for React's own notes about a component: there are none here. What React Three Fiber wants of it is the
 *  contexts round its canvas. */
import React from 'react';
import {contexts} from '../react.mjs';

const h = React.createElement, nothing = () => undefined;
export const FiberProvider = ({children}) => children, traverseFiber = nothing, useFiber = nothing, useContainer = nothing;
export const useNearestChild = () => React.useRef(undefined), useNearestParent = useNearestChild;
export const useContextMap = () => new Map(contexts());
/** A component that gives the contexts of this place to a tree of another kind. */
export const useContextBridge = () => {
  const all = React.useRef(null);
  all.current = contexts();
  return React.useMemo(() => ({children}) => all.current.reduce((inside, [c, value]) => h(c.Provider, {value}, inside), children), []);
};
const Through = ({children}) => children;
export const useActivityBridge = () => Through;
