import {act, renderHook} from '@testing-library/react';
import {useChatViewport} from '../useChatViewport';

const originalViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');
const {body} = document;

function setup() {
  const viewport = Object.assign(new EventTarget(), {height: window.innerHeight, offsetTop: 0, scale: 1});
  Object.defineProperty(window, 'visualViewport', {configurable: true, value: viewport});
  const {unmount} = renderHook(useChatViewport);
  const change = (type: 'scroll' | 'resize', values: Partial<typeof viewport>) => {
    Object.assign(viewport, values);
    viewport.dispatchEvent(new Event(type));
    act(() => jest.advanceTimersByTime(20));
  };
  return {viewport, change, unmount};
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  if (originalViewport) Object.defineProperty(window, 'visualViewport', originalViewport);
  else Reflect.deleteProperty(window, 'visualViewport');
});

it('keeps following the keyboard while focus moves to the portaled tool search', () => {
  const {change} = setup();
  change('resize', {height: 410});
  expect(body).toHaveAttribute('data-chat-keyboard', 'open');
  expect(body.style.getPropertyValue('--chat-viewport-height')).toBe('410px');
  const search = body.appendChild(document.createElement('input'));
  search.focus();
  change('scroll', {offsetTop: 65});
  change('resize', {height: 384});
  expect(body.style.getPropertyValue('--chat-viewport-top')).toBe('65px');
  expect(body.style.getPropertyValue('--chat-viewport-height')).toBe('384px');
  change('resize', {height: 182});
  expect(body).toHaveAttribute('data-chat-keyboard', 'compact');
  search.remove();
  change('resize', {height: window.innerHeight, offsetTop: 0});
  expect(body).not.toHaveAttribute('data-chat-keyboard');
  expect(body.style.getPropertyValue('--chat-viewport-height')).toBe('');
  expect(body.style.getPropertyValue('--chat-viewport-top')).toBe('');
});

it('ignores small changes from browser controls and pinch zoom', () => {
  const {change} = setup();
  change('resize', {height: window.innerHeight - 45});
  expect(body).not.toHaveAttribute('data-chat-keyboard');
  change('resize', {height: window.innerHeight / 2, scale: 2});
  expect(body).not.toHaveAttribute('data-chat-keyboard');
});

it('restores navigation and cancels pending viewport updates when leaving the chat', () => {
  const {viewport, change, unmount} = setup();
  change('resize', {height: 400});
  viewport.dispatchEvent(new Event('scroll'));
  unmount();
  change('resize', {height: 320});
  expect(body).not.toHaveAttribute('data-chat-keyboard');
  expect(body.style.getPropertyValue('--chat-viewport-height')).toBe('');
  expect(body.style.getPropertyValue('--chat-viewport-top')).toBe('');
});
