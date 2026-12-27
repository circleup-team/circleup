import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('motion.css defines shared spring tokens, jump/hop keyframes, and reduced-motion guards', () => {
  const css = read('../src/shared/motion/motion.css');
  for (const token of ['--ease-spring:', '--ease-bounce:', '--ease-smooth:', '--dur-quick:', '--dur-base:', '--dur-pop:']) {
    assert.ok(css.includes(token), `Missing token ${token}`);
  }
  for (const frame of ['cu-hop-in', 'cu-jump-down', 'cu-badge-jump', 'cu-pop-spring', 'cu-bell-wiggle', 'cu-lift-in', 'cu-toast-drop', 'cu-row-enter']) {
    assert.match(css, new RegExp(`@keyframes ${frame}\\b`), `Missing keyframe ${frame}`);
  }
  assert.match(css, /:root\[data-reduced-motion='true'\]/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(read('../src/main.tsx'), /import '\.\/shared\/motion\/motion\.css'/);
});

test('UI, notifications, sidebar, chat, and expenses stylesheets wire purposeful animations', () => {
  assert.match(read('../src/components/ui/ui.css'), /cu-toast-drop/);
  assert.match(read('../src/components/ui/ui.css'), /cu-hop-in/);
  assert.match(read('../src/components/ui/ui.css'), /cu-lift-in/);
  assert.match(read('../src/features/notifications/notifications.css'), /cu-bell-wiggle/);
  assert.match(read('../src/features/notifications/notifications.css'), /cu-badge-jump/);
  assert.match(read('../src/features/groups/groupSidebar.css'), /cu-badge-jump/);
  assert.match(read('../src/features/chat/chat.css'), /cu-hop-in/);
  assert.match(read('../src/features/chat/chat.css'), /cu-jump-down/);
  assert.match(read('../src/features/chat/chat.css'), /cu-pop-spring/);
  assert.match(read('../src/features/expenses/expenses.css'), /cu-pop-spring/);
});

test('a message keeps no transform after it has arrived, or a photo or video opened in it stays under the others', () => {
  const [rule] = read('../src/features/chat/chat.css').match(/^\.cu-chat-msg \{[^}]*\}/m) ?? [''];
  assert.match(rule, /animation: cu-lift-in .* backwards;/);
});
