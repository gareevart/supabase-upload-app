import '@testing-library/jest-dom';
import { I18nProvider, useI18n } from '@/app/contexts/I18nContext';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@gravity-ui/uikit';
import { TextEncoder } from 'node:util';
import Playground from '../Playground';
import {useAuth} from '@/app/contexts/AuthContext';
import {PREVIEW_PREFIX} from '@/lib/workspace-runtime/preview-document';
import { translateRunError } from '../messages';
import { playgroundFetch } from '@/lib/playground/request';

jest.mock('@gravity-ui/navigation', () => {
  const ActionBar = ({ children, ...props }: React.ComponentProps<'div'>) => <div {...props}>{children}</div>;
  const Slot = ({ children }: React.PropsWithChildren) => <div>{children}</div>;
  return { ActionBar: Object.assign(ActionBar, { Section: Slot, Group: Slot, Item: Slot }) };
});
jest.mock('@/features/favorites/ui/FavoriteToggleButton', () => ({ FavoriteToggleButton: () => null }));
jest.mock('@/app/contexts/AuthContext', () => ({useAuth: jest.fn(() => ({user: null}))}));
jest.mock('../SpriteTerminal', () => ({
  __esModule: true,
  default: ({visible}: {visible: boolean}) => <div data-testid="sprite" data-visible={visible} />,
}));
jest.mock('@/lib/playground/request', () => ({ playgroundFetch: jest.fn() }));
jest.mock('../CodeEditor', () => ({
  __esModule: true,
  default: ({ name, value, onChange }: { name: string; value: string; onChange: (value: string) => void }) =>
    <textarea aria-label={name} value={value} onChange={(event) => onChange(event.target.value)} />,
}));

beforeEach(() => {
  Object.assign(globalThis, { TextEncoder });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (query: string) => ({
    media: query, matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn(),
    addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  }) });
  sessionStorage.clear();
  sessionStorage.setItem('gareev-playground-files-v2', JSON.stringify({
    entry: 'main.js', files: [{name: 'main.js', content: 'console.log("Existing draft");'}], folders: [],
  }));
  localStorage.clear();
  jest.clearAllMocks();
  (useAuth as jest.Mock).mockReturnValue({user: null});
  (playgroundFetch as jest.Mock).mockReset();
  Object.assign(globalThis, { fetch: jest.fn(() => new Promise(() => {})) });
});

function Providers({ children }: React.PropsWithChildren) {
  return <ThemeProvider theme="light" scoped><I18nProvider>{children}</I18nProvider></ThemeProvider>;
}
const demoBudget = {
  enabled: true, remainingSeconds: 17800, totalSeconds: 18000, active: false,
};
const mockBudget = (data: object) => ({
  ok: true, json: async () => data,
});

const addFile = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'New file' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'New filename' }), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
};

it('places the icon-only root action alongside create file and folder and returns creation to the root', () => {
  sessionStorage.setItem('gareev-playground-files-v2', JSON.stringify({
    files: [], entry: '', folders: ['docs'],
  }));
  render(<Playground />, { wrapper: Providers });
  const explorer = screen.getByRole('complementary', { name: 'Explorer' });
  const root = within(explorer).getByRole('button', { name: 'Project root' });
  const createFile = within(explorer).getByRole('button', { name: 'New file' });
  const createFolder = within(explorer).getByRole('button', { name: 'New folder' });
  expect(root).toHaveClass('g-button_size_m');
  expect(root).toHaveTextContent(/^$/);
  expect(root.querySelector('svg')).toBeInTheDocument();
  expect(root.parentElement?.parentElement).toContainElement(createFile);
  expect(root.parentElement?.parentElement).toContainElement(createFolder);
  fireEvent.click(screen.getByRole('treeitem', { name: 'docs' }));
  fireEvent.click(root);
  fireEvent.click(createFile);
  fireEvent.change(within(explorer).getByRole('textbox', { name: 'New filename' }), { target: { value: 'root.js' } });
  fireEvent.click(within(explorer).getByRole('button', { name: 'Create' }));
  expect(screen.getByRole('textbox', { name: 'root.js' })).toBeInTheDocument();
});

it('uses the native medium size for Workspace actions and adjacent inputs', () => {
  const { container } = render(<Playground browserLinuxEnabled={false} linuxPreviewEnabled={false} />, { wrapper: Providers });
  const expectMedium = (buttons: Iterable<Element>) => {
    for (const button of buttons) expect(button).toHaveClass('g-button_size_m');
  };
  expectMedium(container.querySelectorAll('.g-button'));
  fireEvent.click(screen.getByRole('button', { name: 'New file' }));
  const create = screen.getByRole('button', { name: 'Create' });
  expect(create).toHaveClass('g-button_size_m');
  expect(screen.getByRole('textbox', { name: 'New filename' }).closest('.g-text-input')).toHaveClass('g-text-input_size_m');
  fireEvent.click(screen.getByRole('radio', { name: 'Terminal' }));
  const terminal = screen.getByRole('region', { name: 'Terminal' });
  expectMedium(terminal.querySelectorAll('.g-button'));
  expect(within(terminal).getByRole('textbox', { name: 'Terminal command' }).closest('.g-text-input')).toHaveClass('g-text-input_size_m');
  fireEvent.click(screen.getByRole('radio', { name: 'Files' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete selected item' }));
  expect(screen.getByRole('button', { name: 'Delete' })).toHaveClass('g-button_size_m');
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('g-button_size_m');
});

it.each([
  ['script.js', 'console.log(4)'],
  ['script.ts', 'const value: number = 4; console.log(value)'],
  ['script.py', 'print(4)'],
])('creates and runs the selected %s file, then restores the draft after reload', async (name, content) => {
  (playgroundFetch as jest.Mock).mockResolvedValue({
    ok: true, json: async () => ({ kind: 'output', output: '4', exitCode: 0 }),
  });
  const view = render(<Playground />, { wrapper: Providers });
  addFile(name);
  const editor = screen.getByRole('textbox', { name });
  fireEvent.change(editor, { target: { value: content } });
  fireEvent.click(screen.getByRole('button', { name: 'Run ' + name }));
  expect(await screen.findByText(name + ' · Exit code: 0')).toBeInTheDocument();
  expect(screen.getByText('4')).toBeInTheDocument();
  expect(playgroundFetch).toHaveBeenCalledTimes(1);
  const [, request] = (playgroundFetch as jest.Mock).mock.calls[0];
  expect(JSON.parse(request.body)).toEqual({
    mode: 'files', entry: name,
    files: [{ name: 'main.js', content: expect.any(String) }, { name, content }],
  });
  view.unmount();
  render(<Playground />, { wrapper: Providers });
  expect(screen.getByRole('textbox', { name })).toHaveValue(content);
});

it('opens files from the Explorer by mouse and keyboard and stays in sync with the editor tabs', () => {
  render(<Playground />, { wrapper: Providers });
  addFile('helper.ts');
  fireEvent.change(screen.getByRole('textbox', { name: 'helper.ts' }), { target: { value: 'export const value = 42;' } });

  const list = screen.getByRole('tree', { name: 'Workspace files' });
  const main = within(list).getByRole('treeitem', { name: 'main.js', selected: false });
  const helper = within(list).getByRole('treeitem', { name: 'helper.ts', selected: true });
  fireEvent.click(main);

  expect(main).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tab', { name: 'main.js', selected: true })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Run main.js' })).toBeInTheDocument();

  act(() => list.focus());
  expect(list).toHaveFocus();
  fireEvent.keyDown(list, { key: 'ArrowDown' });
  expect(list).toHaveAttribute('aria-activedescendant', helper.id);
  expect(main).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(list, { key: 'Enter' });

  expect(helper).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('textbox', { name: 'helper.ts' })).toHaveValue('export const value = 42;');
  expect(screen.getByRole('button', { name: 'Run helper.ts' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'main.js' }));
  expect(main).toHaveAttribute('aria-selected', 'true');
});

it('does not switch files while a run is in progress', () => {
  (playgroundFetch as jest.Mock).mockImplementation(() => new Promise(() => {}));
  render(<Playground />, { wrapper: Providers });
  addFile('helper.ts');
  const list = screen.getByRole('tree', { name: 'Workspace files' });
  act(() => list.focus());
  fireEvent.click(screen.getByRole('button', { name: 'Run helper.ts' }));

  fireEvent.click(screen.getByRole('radio', { name: 'Files' }));
  const main = within(list).getByRole('treeitem', { name: 'main.js' });
  expect(main).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(main);
  fireEvent.keyDown(list, { key: 'ArrowUp' });
  fireEvent.keyDown(list, { key: 'Enter' });
  expect(screen.getByRole('textbox', { name: 'helper.ts' })).toBeInTheDocument();
});

const addFolder = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Folder name' }), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
};

describe('editor tabs', () => {
  const open = (name: string) => fireEvent.click(screen.getByRole('treeitem', {name}));
  const close = (path: string) => fireEvent.click(screen.getByRole('button', {name: 'Close tab ' + path}));
  const active = (path: string) => screen.getByRole('tab', {name: path, selected: true});
  const paths = () => screen.queryAllByRole('tab').map(tab => tab.getAttribute('aria-label'));

  it('opens just the entry of a 20-file project and never duplicates a reopened tab', () => {
    const files = Array.from({length: 20}, (_, i) => ({name: `file-${i}.ts`, content: String(i)}));
    const draft = JSON.stringify({files, folders: [], entry: 'file-12.ts'});
    sessionStorage.setItem('gareev-playground-files-v2', draft);
    const view = render(<Playground />, {wrapper: Providers});
    expect(screen.getAllByRole('treeitem')).toHaveLength(20);
    expect(paths()).toEqual(['file-12.ts']);
    open('file-3.ts');
    open('file-12.ts');
    open('file-3.ts');
    expect(paths()).toEqual(['file-12.ts', 'file-3.ts']);
    expect(active('file-3.ts')).toBeInTheDocument();
    close('file-12.ts');
    expect(paths()).toEqual(['file-3.ts']);
    expect(screen.getByRole('textbox', {name: 'file-3.ts'})).toHaveValue('3');
    expect(sessionStorage.getItem('gareev-playground-files-v2')).toBe(draft);
    view.unmount();
    render(<Playground />, {wrapper: Providers});
    expect(paths()).toEqual(['file-3.ts']);
    expect(screen.getAllByRole('treeitem')).toHaveLength(20);
  });

  it('selects the next tab, then the previous tab, and keeps edits after closing the last tab', () => {
    const view = render(<Playground />, {wrapper: Providers});
    addFile('second.ts');
    addFile('third.ts');
    fireEvent.click(screen.getByRole('tab', {name: 'second.ts'}));
    close('second.ts');
    expect(active('third.ts')).toBeInTheDocument();
    close('third.ts');
    expect(active('main.js')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', {name: 'main.js'}), {target: {value: 'console.log(42)'}});
    close('main.js');
    expect(paths()).toEqual([]);
    expect(screen.getByText('No open file')).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Run main.js'})).not.toBeInTheDocument();
    expect(screen.queryByRole('button', {name: 'Delete active file'})).not.toBeInTheDocument();
    view.unmount();
    render(<Playground />, {wrapper: Providers});
    expect(paths()).toEqual([]);
    expect(screen.getAllByRole('treeitem')).toHaveLength(3);
    open('main.js');
    expect(screen.getByRole('textbox', {name: 'main.js'})).toHaveValue('console.log(42)');
  });

  it('closes a focused tab with Delete without deleting its file', () => {
    render(<Playground />, {wrapper: Providers});
    addFile('draft.ts');
    const tab = active('draft.ts');
    act(() => tab.focus());
    fireEvent.keyDown(tab, {key: 'Delete', code: 'Delete'});
    expect(active('main.js')).toBeInTheDocument();
    expect(screen.queryByRole('tab', {name: 'draft.ts'})).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('treeitem', {name: 'draft.ts'})).toBeInTheDocument();
  });

  it('can close other tabs or all tabs without changing the project tree', async () => {
    render(<Playground />, {wrapper: Providers});
    addFile('keep.ts');
    addFile('third.ts');
    open('keep.ts');
    fireEvent.click(screen.getByRole('button', {name: 'Tab actions'}));
    fireEvent.click(await screen.findByText('Close other tabs'));
    expect(paths()).toEqual(['keep.ts']);
    expect(active('keep.ts')).toBeInTheDocument();
    open('main.js');
    fireEvent.click(screen.getByRole('button', {name: 'Tab actions'}));
    fireEvent.click(await screen.findByText('Close all tabs'));
    expect(paths()).toEqual([]);
    expect(screen.getByText('No open file')).toBeInTheDocument();
    expect(screen.getAllByRole('treeitem')).toHaveLength(3);
  });

  it('renames and removes only the tabs under the affected folder, including duplicate basenames', async () => {
    render(<Playground />, {wrapper: Providers});
    addFolder('src');
    addFile('main.js');
    addFile('other.js');
    expect(paths()).toEqual(['main.js', 'src/main.js', 'src/other.js']);
    open('src');
    fireEvent.click(screen.getByRole('button', {name: 'Rename selected item'}));
    fireEvent.change(screen.getByRole('textbox', {name: 'New name'}), {target: {value: 'lib'}});
    fireEvent.click(screen.getByRole('button', {name: 'Rename'}));
    expect(paths()).toEqual(['main.js', 'lib/main.js', 'lib/other.js']);
    expect(active('lib/other.js')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Delete selected item'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Delete'}));
    expect(await screen.findByRole('tab', {name: 'main.js', selected: true})).toBeInTheDocument();
    expect(paths()).toEqual(['main.js']);
  });
});

it('creates and edits arbitrary text files in nested folders, then restores the tree and document', () => {
  const view = render(<Playground />, { wrapper: Providers });
  addFolder('src');
  addFolder('assets');
  addFile('README');
  const tree = screen.getByRole('tree', { name: 'Workspace files' });
  expect(within(tree).getByRole('treeitem', { name: 'README' })).toHaveAttribute('aria-level', '3');
  const editor = screen.getByRole('textbox', { name: 'src/assets/README' });
  fireEvent.change(editor, { target: { value: 'A text file with no extension.' } });
  expect(screen.getByRole('button', { name: 'Open a JavaScript, TypeScript, or Python file to run, or HTML to preview' })).toBeDisabled();

  view.unmount();
  render(<Playground />, { wrapper: Providers });
  expect(screen.getByRole('treeitem', { name: 'assets' })).toHaveAttribute('aria-level', '2');
  expect(screen.getByRole('textbox', { name: 'src/assets/README' })).toHaveValue('A text file with no extension.');
});

it('handles extensionless names that match JavaScript object properties', () => {
  render(<Playground />, { wrapper: Providers });
  addFolder('__proto__');
  addFile('constructor');
  expect(screen.getByRole('treeitem', { name: '__proto__' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: '__proto__/constructor' })).toBeInTheDocument();
});

it('renames folders and confirms recursive deletion while preserving other files', async () => {
  render(<Playground />, { wrapper: Providers });
  addFolder('src');
  addFile('.gitignore');
  fireEvent.change(screen.getByRole('textbox', { name: 'src/.gitignore' }), { target: { value: 'node_modules/' } });
  fireEvent.click(screen.getByRole('treeitem', { name: 'src' }));
  fireEvent.click(screen.getByRole('button', { name: 'Rename selected item' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'New name' }), { target: { value: 'source' } });
  fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
  expect(screen.getByRole('textbox', { name: 'source/.gitignore' })).toHaveValue('node_modules/');

  fireEvent.click(screen.getByRole('button', { name: 'Delete selected item' }));
  expect(await screen.findByText('Delete source and everything inside it? This cannot be undone.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  expect(await screen.findByRole('textbox', { name: 'main.js' })).toBeInTheDocument();
  expect(screen.queryByRole('treeitem', { name: 'source' })).not.toBeInTheDocument();
  expect(screen.queryByRole('treeitem', { name: '.gitignore' })).not.toBeInTheDocument();
});

it('switches between Files and a full terminal without discarding the draft or remounting the terminal', () => {
  render(<Playground />, { wrapper: Providers });
  addFile('custom.py');
  fireEvent.change(screen.getByRole('textbox', { name: 'custom.py' }), { target: { value: 'print(1)' } });
  expect(screen.queryByRole('radio', { name: 'GitHub / Vite' })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Terminal' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'Terminal' }));
  const terminal = screen.getByRole('region', { name: 'Terminal' });
  expect(terminal.parentElement).toHaveAttribute('data-view', 'terminal');
  expect(screen.queryByRole('tree')).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'custom.py' })).not.toBeInTheDocument();
  fireEvent.change(within(terminal).getByRole('textbox', { name: 'Terminal command' }), {target: {value: 'npm install'}});
  fireEvent.click(screen.getByRole('radio', { name: 'Files' }));
  expect(screen.getByRole('tree')).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'custom.py' })).toHaveValue('print(1)');
  fireEvent.click(screen.getByRole('radio', { name: 'Terminal' }));
  expect(screen.getByRole('region', { name: 'Terminal' })).toBe(terminal);
  expect(within(terminal).getByRole('textbox', { name: 'Terminal command' })).toHaveValue('npm install');
});

it('displays the shared quota and disables Run when it runs out', async () => {
  (fetch as jest.Mock).mockResolvedValue(mockBudget({ ...demoBudget, remainingSeconds: 0 }));
  render(<Playground />, { wrapper: Providers });
  fireEvent.click(screen.getByRole('button', { name: 'Cloud Runtime' }));
  const budget = within(await screen.findByRole('group', { name: 'Cloud Runtime' }));
  expect(await budget.findByText('5h every 30 days')).toBeInTheDocument();
  expect(budget.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '0h 00m 00s');
  expect(screen.queryByText(/starts left today/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/sandbox uptime/i)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Run main.js' })).toBeDisabled();
});

it.each([
  [18_000, 'success', '5h 00m 00s'],
  [7_200, 'success', '2h 00m 00s'],
  [7_199, 'warning', '1h 59m 59s'],
  [3_600, 'warning', '1h 00m 00s'],
  [3_599, 'danger', '0h 59m 59s'],
])('shows %i seconds inside the progress bar with %s tone', async (remainingSeconds, tone, time) => {
  (fetch as jest.Mock).mockResolvedValue(mockBudget({ ...demoBudget, remainingSeconds }));
  render(<Playground />, { wrapper: Providers });
  const trigger = screen.getByRole('button', { name: 'Cloud Runtime' });
  expect(trigger).toHaveTextContent('Budget');
  fireEvent.click(trigger);
  const bar = await screen.findByRole('progressbar');
  expect(bar).toHaveAttribute('data-budget-tone', tone);
  expect(bar).toHaveAttribute('aria-valuetext', time);
  expect(within(bar).getAllByText(time).length).toBeGreaterThan(0);
});

it('does not block Run or Terminal on a legacy zero count when runtime is available', async () => {
  (fetch as jest.Mock).mockResolvedValue(mockBudget({ ...demoBudget, remainingStarts: 0, dailyStarts: 10 }));
  (playgroundFetch as jest.Mock).mockResolvedValue({
    ok: true, json: async () => ({ kind: 'terminal', output: 'added a package', exitCode: 0, changes: {
      folders: [], files: [{ name: 'package.json', content: '{"dependencies":{"react":"18"}}' }],
    } }),
  });
  render(<Playground />, { wrapper: Providers });
  fireEvent.click(screen.getByRole('button', { name: 'Cloud Runtime' }));
  expect(await screen.findByRole('progressbar')).toHaveAttribute('aria-valuetext', '4h 56m 40s');
  fireEvent.click(screen.getByRole('button', { name: 'Cloud Runtime' }));
  expect(screen.getByRole('button', { name: 'Run main.js' })).toBeEnabled();
  fireEvent.click(screen.getByRole('radio', { name: 'Terminal' }));
  const terminal = within(screen.getByRole('region', { name: 'Terminal' }));
  fireEvent.change(terminal.getByRole('textbox', { name: 'Terminal command' }), { target: { value: 'npm install react' } });
  fireEvent.click(terminal.getByRole('button', { name: 'Run' }));
  expect(await terminal.findByText('added a package')).toBeInTheDocument();
  expect(playgroundFetch).toHaveBeenCalledTimes(1);
});

it('uses the post action bar and translates the workspace, dialogs and existing errors with the current site language', async () => {
  localStorage.setItem('app-language', 'ru');
  (playgroundFetch as jest.Mock).mockResolvedValue({
    ok: false, json: async () => ({ error: 'Dependency install failed (exit 1).', logs: 'npm error' }),
  });
  function LanguageSwitch() {
    const { setLanguage } = useI18n();
    return <button onClick={() => setLanguage('en')}>EN</button>;
  }
  render(<><Playground /><LanguageSwitch /></>, { wrapper: Providers });
  const crumb = screen.getByRole('link', { name: 'Проекты' });
  expect(crumb).toHaveAttribute('href', '/projects');
  expect(crumb.closest('.page-action-bar')).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 1, name: 'Workspace' })).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Файлы' })).toBeInTheDocument();
  expect(screen.getByRole('tree', { name: 'Файлы рабочей области' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Удалить открытый файл' }));
  expect(await screen.findByText('Удалить main.js из рабочей области? Это действие нельзя отменить.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Запустить main.js' }));
  expect(await screen.findByText(/Не удалось выполнить этап «Установка зависимостей»/)).toBeInTheDocument();
  expect(screen.getByText('npm error')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'EN' }));
  expect(screen.getByRole('link', { name: 'Projects' })).toBeInTheDocument();
  expect(screen.getByText('Dependency install failed (exit 1).')).toBeInTheDocument();
});

it('runs an HTML file, keeps the editor open, restores the preview on reload, and stops it', async () => {
  const preview = {
    kind: 'preview', source: 'html', previewUrl: 'https://example.vercel.run/pages/index.html',
    runId: 'f02fe46c-a3d5-4bee-8f64-0ab151028a10', expiresAt: new Date(Date.now() + 30_000).toISOString(),
  };
  (playgroundFetch as jest.Mock)
    .mockResolvedValueOnce({ ok: true, json: async () => preview })
    .mockResolvedValueOnce({ ok: true });
  const view = render(<Playground />, { wrapper: Providers });
  addFolder('pages');
  addFile('index.html');
  fireEvent.change(screen.getByRole('textbox', { name: 'pages/index.html' }), { target: { value: '<h1>Hello</h1>' } });
  expect(screen.getAllByText(/Preview files are public/)).not.toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Run pages/index.html' }));
  const iframe = await screen.findByTitle('HTML preview');
  expect(iframe).toHaveAttribute('src', preview.previewUrl);
  expect(iframe.closest('[data-mobile-pane]')).toHaveAttribute('data-mobile-pane', 'preview');
  expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin');
  expect(screen.getByRole('link', { name: 'Open HTML in a new tab' })).toHaveAttribute('href', preview.previewUrl);
  expect(screen.getByText(/Sandbox shuts down in/)).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'pages/index.html' })).toHaveValue('<h1>Hello</h1>');
  expect(JSON.parse((playgroundFetch as jest.Mock).mock.calls[0][1].body)).toMatchObject({
    mode: 'files', entry: 'pages/index.html', folders: ['pages'],
  });
  view.unmount();
  render(<Playground />, { wrapper: Providers });
  expect(screen.getByTitle('HTML preview')).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Files' })).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Stop preview' }));
  expect(await screen.findByRole('button', { name: 'Run pages/index.html' })).toBeInTheDocument();
  expect(screen.queryByTitle('HTML preview')).not.toBeInTheDocument();
  expect(playgroundFetch).toHaveBeenLastCalledWith('/api/playground?runId=' + preview.runId, { method: 'DELETE' });
});

it('blocks an HTML preview when shared runtime is enough only for a script', async () => {
  (fetch as jest.Mock).mockResolvedValue(mockBudget({ ...demoBudget, remainingSeconds: 60 }));
  render(<Playground />, { wrapper: Providers });
  const trigger = screen.getByRole('button', { name: 'Cloud Runtime' });
  fireEvent.click(trigger);
  expect(await screen.findByRole('progressbar')).toHaveAttribute('aria-valuetext', '0h 01m 00s');
  fireEvent.click(trigger);
  expect(screen.getByRole('button', { name: 'Run main.js' })).toBeEnabled();
  addFile('index.html');
  expect(screen.getByRole('button', { name: 'Run index.html' })).toBeDisabled();
});

it('sends both npm manifests with the selected entry and separates dependency logs from script output', async () => {
  let finish!: (response: unknown) => void;
  (playgroundFetch as jest.Mock).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const files = [
    { name: 'main.ts', content: 'import isNumber from "is-number"; console.log(isNumber("42"));' },
    { name: 'package.json', content: '{"type":"module","dependencies":{"is-number":"7.0.0"}}' },
    { name: 'package-lock.json', content: '{"lockfileVersion":3,"packages":{}}' },
  ];
  sessionStorage.setItem('gareev-playground-files-v2', JSON.stringify({
    files, entry: 'main.ts', folders: [], expires: Date.now() + 60_000,
  }));
  render(<Playground />, { wrapper: Providers });
  fireEvent.click(screen.getByRole('button', { name: 'Run main.ts' }));
  expect(screen.getByRole('status')).toHaveTextContent('Preparing npm dependencies and running the file');
  expect(JSON.parse((playgroundFetch as jest.Mock).mock.calls[0][1].body)).toEqual({ mode: 'files', entry: 'main.ts', files });
  finish({ ok: true, json: async () => ({ kind: 'output', installLogs: 'added 1 package', output: 'true', exitCode: 0 }) });
  expect(await screen.findByText('npm dependencies installed')).toBeInTheDocument();
  expect(screen.getByText('added 1 package')).toBeInTheDocument();
  expect(screen.getByText('Script output')).toBeInTheDocument();
  expect(screen.getByText('true')).toBeInTheDocument();
  expect(screen.getByText('main.ts · Exit code: 0')).toBeInTheDocument();
});

const makeDragTransfer = () => {
  const types: string[] = [];
  return {
    types, dropEffect: 'none', effectAllowed: 'none',
    setData(type: string) { if (!types.includes(type)) types.push(type); },
  };
};

it('drags the open file into a collapsed folder and back to the root without changing its content', () => {
  sessionStorage.setItem('gareev-playground-files-v2', JSON.stringify({
    files: [{ name: 'src/notes.js', content: 'console.log(8)' }],
    entry: 'src/notes.js', folders: ['src', 'docs'], expires: Date.now() + 60_000,
  }));
  const view = render(<Playground />, { wrapper: Providers });
  const source = screen.getByRole('treeitem', { name: 'notes.js' });
  const target = screen.getByRole('treeitem', { name: 'docs' });
  fireEvent.click(target);
  fireEvent.click(target);
  expect(target).toHaveAttribute('aria-expanded', 'false');

  const transfer = makeDragTransfer();
  fireEvent.dragStart(source, { dataTransfer: transfer });
  expect(source).toHaveAttribute('data-drag-source', 'true');
  expect(fireEvent.dragOver(target, { dataTransfer: transfer })).toBe(false);
  expect(target).toHaveAttribute('data-drop-target', 'true');
  expect(transfer.dropEffect).toBe('move');
  fireEvent.drop(target, { dataTransfer: transfer });
  expect(target).not.toHaveAttribute('data-drop-target');
  expect(target).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('textbox', { name: 'docs/notes.js' })).toHaveValue('console.log(8)');

  const moved = screen.getByRole('treeitem', { name: 'notes.js' });
  const root = screen.getByRole('button', { name: 'Project root' });
  const rootTransfer = makeDragTransfer();
  fireEvent.dragStart(moved, { dataTransfer: rootTransfer });
  expect(fireEvent.dragOver(root, { dataTransfer: rootTransfer })).toBe(false);
  fireEvent.drop(root, { dataTransfer: rootTransfer });
  expect(screen.getByRole('textbox', { name: 'notes.js' })).toHaveValue('console.log(8)');
  view.unmount();
  render(<Playground />, { wrapper: Providers });
  expect(screen.getByRole('textbox', { name: 'notes.js' })).toHaveValue('console.log(8)');
});

it('opens a collapsed folder when a dragged file hovers over it', () => {
  jest.useFakeTimers();
  try {
    sessionStorage.setItem('gareev-playground-files-v2', JSON.stringify({
      files: [{ name: 'notes.js', content: 'hello' }],
      entry: 'notes.js', folders: ['docs', 'docs/nested'], expires: Date.now() + 60_000,
    }));
    render(<Playground />, { wrapper: Providers });
    const target = screen.getByRole('treeitem', { name: 'docs' });
    fireEvent.click(target);
    fireEvent.click(target);
    const source = screen.getByRole('treeitem', { name: 'notes.js' });
    const transfer = makeDragTransfer();
    fireEvent.dragStart(source, { dataTransfer: transfer });
    fireEvent.dragOver(target, { dataTransfer: transfer });
    expect(screen.queryByRole('treeitem', { name: 'nested' })).not.toBeInTheDocument();
    act(() => jest.advanceTimersByTime(650));
    const nested = screen.getByRole('treeitem', { name: 'nested' });
    fireEvent.dragOver(nested, { dataTransfer: transfer });
    fireEvent.drop(nested, { dataTransfer: transfer });
    expect(screen.getByRole('textbox', { name: 'docs/nested/notes.js' })).toHaveValue('hello');
  } finally {
    jest.useRealTimers();
  }
});

it('rejects external drags, filename conflicts, and dropping a folder into its own descendant', () => {
  sessionStorage.setItem('gareev-playground-files-v2', JSON.stringify({
    files: [{ name: 'src/notes.js', content: 'first' }, { name: 'docs/notes.js', content: 'second' }],
    entry: 'src/notes.js', folders: ['src', 'src/nested', 'docs'], expires: Date.now() + 60_000,
  }));
  render(<Playground />, { wrapper: Providers });
  const docs = screen.getByRole('treeitem', { name: 'docs' });
  const source = screen.getByRole('treeitem', { name: 'notes.js', selected: true });
  const external = makeDragTransfer();
  external.setData('Files');
  expect(fireEvent.dragOver(docs, { dataTransfer: external })).toBe(true);
  fireEvent.drop(docs, { dataTransfer: external });

  const transfer = makeDragTransfer();
  fireEvent.dragStart(source, { dataTransfer: transfer });
  expect(fireEvent.dragOver(docs, { dataTransfer: transfer })).toBe(true);
  fireEvent.drop(docs, { dataTransfer: transfer });
  fireEvent.dragEnd(source, { dataTransfer: transfer });
  expect(source).not.toHaveAttribute('data-drag-source');

  const folder = screen.getByRole('treeitem', { name: 'src' });
  const nested = screen.getByRole('treeitem', { name: 'nested' });
  const folderTransfer = makeDragTransfer();
  fireEvent.dragStart(folder, { dataTransfer: folderTransfer });
  expect(fireEvent.dragOver(nested, { dataTransfer: folderTransfer })).toBe(true);
  fireEvent.drop(nested, { dataTransfer: folderTransfer });
  expect(docs).not.toHaveAttribute('data-drop-target');
  expect(screen.getByRole('textbox', { name: 'src/notes.js' })).toHaveValue('first');
  expect(screen.getAllByRole('treeitem', { name: 'notes.js' })).toHaveLength(2);
});

it('runs npm create from the terminal and opens imported Gravity UI files in the Explorer', async () => {
  const changes = { folders: ['gravity-app', 'gravity-app/entries'], files: [
    { name: 'gravity-app/package.json', content: '{"dependencies":{"@gravity-ui/uikit":"^7.0.0"}}' },
    { name: 'gravity-app/package-lock.json', content: '{}' },
    { name: 'gravity-app/entries/app.tsx', content: 'export default function App() { return null }' },
  ] };
  (playgroundFetch as jest.Mock).mockResolvedValue({
    ok: true, json: async () => ({ kind: 'terminal', output: 'added packages', exitCode: 0, changes }),
  });
  render(<Playground />, { wrapper: Providers });
  fireEvent.click(screen.getByRole('radio', { name: 'Terminal' }));
  const panel = within(screen.getByRole('region', { name: 'Terminal' }));
  fireEvent.change(panel.getByRole('textbox', { name: 'Terminal command' }), { target: { value: 'npm create @gravity-ui' } });
  fireEvent.click(panel.getByRole('button', { name: 'Run' }));
  const setup = within(panel.getByRole('form', { name: 'Set up a Gravity UI project' }));
  expect(playgroundFetch).not.toHaveBeenCalled();
  expect(setup.getByRole('textbox', { name: 'Project folder' })).toHaveValue('gravity-app');
  fireEvent.change(setup.getByRole('combobox', { name: 'Language' }), { target: { value: 'js' } });
  fireEvent.change(setup.getByRole('textbox', { name: 'Project folder' }), { target: { value: '../oops' } });
  fireEvent.click(setup.getByRole('button', { name: 'Create and install' }));
  expect(setup.getByText(/Use up to 64 lowercase/)).toBeInTheDocument();
  expect(playgroundFetch).not.toHaveBeenCalled();
  fireEvent.change(setup.getByRole('textbox', { name: 'Project folder' }), { target: { value: 'gravity-app' } });
  fireEvent.click(setup.getByRole('checkbox', { name: 'Backend' }));
  fireEvent.click(setup.getByRole('checkbox', { name: 'Frontend' }));
  expect(setup.queryByRole('checkbox', { name: 'React' })).not.toBeInTheDocument();
  fireEvent.click(setup.getByRole('button', { name: 'Create and install' }));
  expect(await panel.findByText(/added packages/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'Files' }));
  expect(await screen.findByRole('textbox', { name: 'gravity-app/entries/app.tsx' })).toHaveValue(changes.files[2].content);
  expect(JSON.parse((playgroundFetch as jest.Mock).mock.calls[0][1].body)).toEqual({
    mode: 'npm', command: 'npm create @gravity-ui', manifests: [],
    setup: { folder: 'gravity-app', language: 'js', frontend: false, styles: false, react: false, backend: true },
  });
  expect(within(screen.getByRole('tree')).getByRole('treeitem', { name: 'package-lock.json' })).toBeInTheDocument();
  expect(panel.getByText('/gravity-app $')).toBeInTheDocument();
  expect(within(screen.getByRole('tree')).getByRole('treeitem', { name: 'main.js' })).toBeInTheDocument();
});

it('keeps Run output and npm commands in the same Terminal history and clears both together', async () => {
  (playgroundFetch as jest.Mock)
    .mockResolvedValueOnce({ ok: true, json: async () => ({ kind: 'output', output: 'script ran', exitCode: 0 }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({
      kind: 'terminal', exitCode: 0, output: 'added package',
      changes: { folders: [], files: [{ name: 'package.json', content: '{"dependencies":{"react":"18"}}' }] },
    }) });
  render(<Playground />, { wrapper: Providers });
  expect(screen.queryByRole('button', { name: 'Console' })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Terminal' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Run main.js' }));
  expect(await screen.findByText('script ran')).toBeInTheDocument();
  const panel = within(screen.getByRole('region', { name: 'Terminal' }));
  const input = panel.getByRole('textbox', { name: 'Terminal command' });
  fireEvent.change(input, { target: { value: 'npm install react' } });
  fireEvent.click(panel.getByRole('button', { name: 'Run' }));
  const commandOutput = await panel.findByText('added package');
  const history = within(panel.getByRole('log'));
  expect(history.getByText('$ npm install react', { exact: false })).toBeInTheDocument();
  expect(history.getByText('script ran').compareDocumentPosition(commandOutput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(panel.getByRole('button', { name: 'Clear' }));
  expect(history.queryByText('added package')).not.toBeInTheDocument();
  expect(history.queryByText('script ran')).not.toBeInTheDocument();
  expect(input).toBeEnabled();
});

it('cancels the Gravity UI setup without starting npm', () => {
  render(<Playground />, { wrapper: Providers });
  fireEvent.click(screen.getByRole('radio', { name: 'Terminal' }));
  const terminal = within(screen.getByRole('region', { name: 'Terminal' }));
  fireEvent.change(terminal.getByRole('textbox', { name: 'Terminal command' }), {
    target: { value: 'npm create @gravity-ui -- --out demo' },
  });
  fireEvent.click(terminal.getByRole('button', { name: 'Run' }));
  expect(terminal.getByRole('textbox', { name: 'Project folder' })).toHaveValue('demo');
  fireEvent.click(terminal.getByRole('button', { name: 'Cancel' }));
  expect(terminal.queryByRole('form', { name: 'Set up a Gravity UI project' })).not.toBeInTheDocument();
  expect(terminal.getByRole('textbox', { name: 'Terminal command' })).toHaveValue('npm create @gravity-ui -- --out demo');
  expect(playgroundFetch).not.toHaveBeenCalled();
});

it.each([
  [401, 'Unauthorized', 'Sign in to your account on this site to run code.'],
  [503, 'Authentication service unavailable', 'Could not check your session. Try again in a moment.'],
])('shows an inline message for response %i rather than a second sign-in button', async (status, error, notice) => {
  (playgroundFetch as jest.Mock).mockResolvedValue({
    ok: false, status, json: async () => ({ error }),
  });
  render(<Playground />, { wrapper: Providers });
  expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Run main.js' }));
  expect(await screen.findByText(notice)).toBeInTheDocument();
});

it('starts with the file tree, opens the editor, and brings Run output into the terminal', async () => {
  (playgroundFetch as jest.Mock).mockResolvedValue({
    ok: true, json: async () => ({ kind: 'output', output: '42', exitCode: 0 }),
  });
  render(<Playground />, { wrapper: Providers });
  const shell = screen.getByRole('heading', { name: 'Workspace' }).closest('[data-mobile-pane]');
  const panels = within(screen.getByRole('radiogroup', { name: 'Panels' }));
  expect(shell).toHaveAttribute('data-mobile-pane', 'files');
  fireEvent.click(screen.getByRole('treeitem', { name: 'main.js' }));
  expect(shell).toHaveAttribute('data-mobile-pane', 'editor');
  fireEvent.click(screen.getByRole('button', { name: 'Run main.js' }));
  expect(shell).toHaveAttribute('data-mobile-pane', 'terminal');
  expect(await screen.findByText('42')).toBeInTheDocument();
  fireEvent.click(panels.getByRole('radio', { name: 'Files' }));
  expect(shell).toHaveAttribute('data-mobile-pane', 'files');
});

describe('mobile navigation while editing code', () => {
  const hidden = 'playground-nav-hidden';
  const query = '(max-width: 767px)';
  let viewport: { matches: boolean };
  let changeViewport: ((event: Event) => void) | undefined;

  beforeEach(() => {
    jest.useFakeTimers();
    viewport = { matches: true };
    changeViewport = undefined;
    const original = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: (media: string) => {
      const result = original(media);
      if (media !== query) return result;
      Object.defineProperty(result, 'matches', { get: () => viewport.matches });
      Object.defineProperty(result, 'addEventListener', { value: (_: string, fn: typeof changeViewport) => { changeViewport = fn; } });
      return result;
    } });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const advance = (ms: number) => act(() => jest.advanceTimersByTime(ms));
  const edit = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: 'main.js' }), { target: { value } });

  it('restores the page action bar, hides navigation five seconds after the first edit and returns it ten seconds after the last edit', () => {
    render(<Playground />, { wrapper: Providers });
    expect(screen.getByLabelText('Workspace actions')).toContainElement(screen.getByRole('link', { name: 'Projects' }));
    advance(5_000);
    expect(document.body).not.toHaveClass(hidden);
    fireEvent.click(screen.getByRole('treeitem', { name: 'main.js' }));
    edit('1');
    advance(4_999);
    expect(document.body).not.toHaveClass(hidden);
    edit('12');
    advance(1);
    expect(document.body).toHaveClass(hidden);
    advance(4_000);
    edit('123');
    advance(9_999);
    expect(document.body).toHaveClass(hidden);
    advance(1);
    expect(document.body).not.toHaveClass(hidden);
    edit('1234');
    advance(5_000);
    expect(document.body).toHaveClass(hidden);
  });

  it('clears navigation timers when leaving code or the page', () => {
    const view = render(<Playground />, { wrapper: Providers });
    fireEvent.click(screen.getByRole('treeitem', { name: 'main.js' }));
    edit('1');
    fireEvent.click(screen.getByRole('radio', { name: 'Terminal' }));
    advance(5_000);
    expect(document.body).not.toHaveClass(hidden);
    fireEvent.click(screen.getByRole('radio', { name: 'Files' }));
    fireEvent.click(screen.getByRole('treeitem', { name: 'main.js' }));
    edit('12');
    advance(5_000);
    expect(document.body).toHaveClass(hidden);
    view.unmount();
    expect(document.body).not.toHaveClass(hidden);
  });

  it('restores navigation on switching to desktop and ignores desktop typing', () => {
    render(<Playground />, { wrapper: Providers });
    fireEvent.click(screen.getByRole('treeitem', { name: 'main.js' }));
    edit('1');
    advance(5_000);
    expect(document.body).toHaveClass(hidden);
    viewport.matches = false;
    act(() => changeViewport?.(new Event('change')));
    expect(document.body).not.toHaveClass(hidden);
    edit('12');
    advance(5_000);
    expect(document.body).not.toHaveClass(hidden);
  });
});


it('recognizes the existing API quota error after the Workspace rename', () => {
  expect(translateRunError((key) => key, 'Playground quota unavailable. No run was started.'))
    .toBe('playground.quotaUnavailable');
});

it('boots Browser Linux in the background and restores the existing editor draft', async () => {
  sessionStorage.setItem('gareev-playground-files-v2', JSON.stringify({
    entry: 'saved.txt', files: [{name: 'saved.txt', content: 'saved before boot'}], folders: [],
  }));
  render(<Playground browserLinuxEnabled />, {wrapper: Providers});
  expect(screen.getByRole('radio', {name: 'Files'})).toBeChecked();
  // JSDOM has no JSPI runtime. Reaching this state proves the terminal
  // checked for support on mount, without pressing Start or selecting a mode.
  expect(await screen.findByText('This browser cannot run Ubuntu (WebAssembly JSPI is required).')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', {name: 'Terminal'}));
  fireEvent.click(screen.getByRole('button', {name: 'Use quick commands'}));
  expect(screen.getByRole('textbox', {name: 'Terminal command'})).toBeEnabled();
  fireEvent.click(screen.getByRole('radio', { name: 'Files' }));
  expect(screen.getByRole('textbox', {name: 'saved.txt'})).toHaveValue('saved before boot');
});

it('opens a clean Workspace with no starter or disabled Run, then keeps the first file after reload', () => {
  sessionStorage.clear();
  const view = render(<Playground />, {wrapper: Providers});
  expect(screen.getByText('Workspace is empty')).toBeInTheDocument();
  expect(within(screen.getByRole('tree')).queryByRole('treeitem')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', {name: 'Run file'})).not.toBeInTheDocument();

  fireEvent.click(within(screen.getByRole('complementary', {name: 'Explorer'})).getByRole('button', {name: 'New file'}));
  fireEvent.change(screen.getByRole('textbox', {name: 'New filename'}), {target: {value: 'first.js'}});
  fireEvent.click(screen.getByRole('button', {name: 'Create'}));
  fireEvent.change(screen.getByRole('textbox', {name: 'first.js'}), {target: {value: 'console.log(1)'}});
  expect(screen.getByRole('button', {name: 'Run first.js'})).toBeEnabled();
  view.unmount();

  render(<Playground />, {wrapper: Providers});
  expect(screen.getByRole('textbox', {name: 'first.js'})).toHaveValue('console.log(1)');
  expect(within(screen.getByRole('tree')).getAllByRole('treeitem')).toHaveLength(1);
});

const terminalPath = '/api/workspace-linux/sprites/terminal';
it('keeps the pilot hidden and skips discovery outside the enabled signed-in Preview', () => {
  const view = render(<Playground spriteTerminalEnabled />, {wrapper: Providers});
  (useAuth as jest.Mock).mockReturnValue({user: {id: 'owner'}});
  view.rerender(<Playground />);
  expect(fetch).not.toHaveBeenCalledWith(terminalPath, expect.anything());
  expect(screen.queryByRole('radio', {name: 'On server'})).toBeNull();
});

it('keeps both terminals mounted when switching and removes Fly on account change', async () => {
  (useAuth as jest.Mock).mockReturnValue({user: {id: 'owner'}});
  (fetch as jest.Mock).mockImplementation((path: string) =>
    path === terminalPath ? Promise.resolve(mockBudget({enabled: true})) : new Promise(() => {}));
  const view = render(<Playground spriteTerminalEnabled />, {wrapper: Providers});
  expect(screen.queryByRole('radio', {name: 'On server'})).toBeNull();
  expect(screen.queryByTestId('sprite')).toBeNull();
  fireEvent.click(screen.getByRole('radio', {name: 'Terminal'}));
  const original = screen.getByRole('textbox', {name: 'Terminal command'});
  fireEvent.change(original, {target: {value: 'pwd'}});
  const server = await screen.findByRole('radio', {name: 'On server'});
  expect(screen.getByRole('radio', {name: 'In project'})).toBeChecked();
  fireEvent.click(server);
  const sprite = await screen.findByTestId('sprite');
  expect(sprite).toHaveAttribute('data-visible', 'true');
  expect(original).not.toBeVisible();
  expect(screen.queryByRole('button', {name: 'Cloud Runtime'})).toBeNull();
  expect(screen.getByRole('radio', {name: 'Terminal'})).toBeChecked();
  fireEvent.click(screen.getByRole('radio', {name: 'In project'}));
  expect(original).toBeVisible();
  expect(original).toHaveValue('pwd');
  expect(sprite).toHaveAttribute('data-visible', 'false');
  fireEvent.click(server);
  (fetch as jest.Mock).mockResolvedValue({ok: false, status: 404});
  (useAuth as jest.Mock).mockReturnValue({user: {id: 'other'}});
  await act(async () => view.rerender(<Playground spriteTerminalEnabled />));
  expect(screen.queryByRole('radio', {name: 'On server'})).toBeNull();
  expect(sprite).not.toBeInTheDocument();
  expect(original).toBeVisible();
});

it('names the command location in Russian and routes Run back to the project', async () => {
  localStorage.setItem('app-language', 'ru');
  (useAuth as jest.Mock).mockReturnValue({user: {id: 'owner'}});
  (fetch as jest.Mock).mockImplementation((path: string) =>
    path === terminalPath ? Promise.resolve(mockBudget({enabled: true})) : new Promise(() => {}));
  (playgroundFetch as jest.Mock).mockResolvedValue(mockBudget({kind: 'output', output: 'ok', exitCode: 0}));
  render(<Playground spriteTerminalEnabled />, {wrapper: Providers});
  fireEvent.click(screen.getByRole('radio', {name: 'Терминал'}));
  fireEvent.click(await screen.findByRole('radio', {name: 'На сервере'}));
  expect(screen.getByText('Где выполнять команды')).toBeVisible();
  expect(screen.queryByText(/Fly|Sprites/i)).toBeNull();
  fireEvent.click(screen.getByRole('radio', {name: 'Файлы'}));
  fireEvent.click(screen.getByRole('button', {name: 'Запустить main.js'}));
  expect(await screen.findByText('ok')).toBeVisible();
  expect(screen.getByRole('radio', {name: 'В проекте'})).toBeChecked();
});

const projectPath = '/api/workspace-linux/sprites/run';
function projectSetup(entry = 'my-app/src/App.tsx') {
  const payload = {
    entry, folders: ['my-app', 'my-app/src', 'my-app/node_modules'],
    files: [
      {name: 'my-app/package.json', content: '{"dependencies":{"react":"19"},"devDependencies":{"vite":"8"}}'},
      {name: 'my-app/index.html', content: '<main></main>'},
      {name: 'my-app/src/App.tsx', content: 'export default () => <div>Hello</div>'},
      {name: 'my-app/.env.local', content: 'excluded'},
      {name: 'my-app/node_modules/helper.js', content: 'excluded'},
      {name: 'other.py', content: 'unrelated'},
    ],
  };
  sessionStorage.setItem('gareev-playground-files-v2', JSON.stringify(payload));
  (useAuth as jest.Mock).mockReturnValue({user: {id: 'owner'}});
  const request = jest.fn();
  (fetch as jest.Mock).mockImplementation((path: string, init: RequestInit) => {
    if (path === terminalPath) return Promise.resolve(mockBudget({enabled: true}));
    if (path === projectPath) return request(init);
    if (path === '/api/workspace-linux/sprites') return Promise.resolve(mockBudget({
      status: 'stopped', budget: {limitCents: 400, spentCents: 2, reached: false},
    }));
    // A different runtime's exhausted budget must not prevent this build.
    return Promise.resolve(mockBudget({...demoBudget, remainingSeconds: 0}));
  });
  return {request, payload};
}

it('runs a nested React project from Files and keeps its isolated preview while editing or visiting Terminal', async () => {
  const {request, payload} = projectSetup();
  request.mockResolvedValueOnce(mockBudget({html: PREVIEW_PREFIX + '<h1>Hello</h1>'}))
    .mockResolvedValueOnce({ok: false, json: async () => ({error: 'install_failed'})})
    .mockResolvedValueOnce(mockBudget({html: PREVIEW_PREFIX + '<h1>Updated</h1>'}));
  render(<Playground spriteTerminalEnabled />, {wrapper: Providers});
  const launch = await screen.findByRole('button', {name: 'Run project my-app on the server'});
  expect(request).not.toHaveBeenCalled();
  expect(await screen.findByText(/\$3\.98/)).toBeInTheDocument();
  fireEvent.click(launch);
  const frame = await screen.findByTitle('App preview');
  expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect(frame.getAttribute('srcdoc')).toContain('&lt;h1>Hello');
  expect(frame.closest('[data-mobile-pane]')).toHaveAttribute('data-mobile-pane', 'preview');
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toMatchObject({method: 'POST', mode: 'same-origin', redirect: 'error'});
  expect(JSON.parse(request.mock.calls[0][0].body)).toEqual({
    root: 'my-app', workspace: {
      files: payload.files.slice(0, 3), folders: ['my-app', 'my-app/src'], entry: 'my-app/index.html',
    },
  });
  expect(playgroundFetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'Expand preview'}));
  fireEvent.click(screen.getByRole('button', {name: 'Show editor'}));
  fireEvent.click(screen.getByRole('radio', {name: 'Terminal'}));
  fireEvent.click(screen.getByRole('radio', {name: 'Files'}));
  expect(await screen.findByText(/\$3\.98/)).toBeInTheDocument();
  expect(screen.getByTitle('App preview')).toBe(frame);
  fireEvent.change(screen.getByRole('textbox', {name: payload.entry}), {target: {value: 'updated'}});
  expect(screen.getByText('Changes pending')).toBeInTheDocument();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', {name: 'Refresh preview'}));
  expect(await screen.findByText(/Could not install dependencies/)).toBeInTheDocument();
  expect(screen.getByTitle('App preview')).toBe(frame);
  fireEvent.click(screen.getByRole('button', {name: 'Refresh preview'}));
  await waitFor(() => expect(screen.getByTitle('App preview')).not.toBe(frame));
  expect(screen.getByTitle('App preview').getAttribute('srcdoc')).toContain('Updated');
  expect(JSON.parse(request.mock.calls[2][0].body).workspace.files[2].content).toBe('updated');
  await act(async () => { fireEvent.click(screen.getByRole('button', {name: 'Close preview'})); });
  expect(screen.queryByTitle('App preview')).toBeNull();
  expect(screen.getByRole('textbox', {name: payload.entry})).toHaveValue('updated');
});

it('never sends a private project to public HTML preview while checking access', async () => {
  const {request} = projectSetup('my-app/index.html');
  let allow!: (result: unknown) => void;
  (fetch as jest.Mock).mockImplementation((path: string) => path === terminalPath
    ? new Promise(resolve => { allow = resolve; }) : new Promise(() => {}));
  render(<Playground spriteTerminalEnabled />, {wrapper: Providers});
  const launch = screen.getByRole('button', {name: 'Run my-app/index.html'});
  expect(launch).toBeDisabled();
  fireEvent.click(launch);
  expect(playgroundFetch).not.toHaveBeenCalled();
  await act(async () => allow({ok: false, status: 404}));
  expect(screen.getByRole('button', {name: 'Run my-app/index.html'})).toBeEnabled();
  expect(screen.getAllByText(/Preview files are public/).length).toBeGreaterThan(0);
  expect(request).not.toHaveBeenCalled();
});

it('drops pending requests and private previews on owner change, and rejects unwrapped documents', async () => {
  const {request} = projectSetup();
  request.mockResolvedValueOnce(mockBudget({html: '<script>unsafe()</script>'}))
    .mockResolvedValueOnce(mockBudget({html: PREVIEW_PREFIX + '<h1>Private</h1>'}))
    .mockImplementationOnce(() => new Promise(() => {}));
  const view = render(<Playground spriteTerminalEnabled />, {wrapper: Providers});
  fireEvent.click(await screen.findByRole('button', {name: 'Run project my-app on the server'}));
  expect(await screen.findByText('Preview is unavailable.')).toBeInTheDocument();
  expect(screen.queryByTitle('App preview')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Refresh preview'}));
  const frame = await screen.findByTitle('App preview');
  fireEvent.click(screen.getByRole('button', {name: 'Refresh preview'}));
  (useAuth as jest.Mock).mockReturnValue({user: null});
  await act(async () => view.rerender(<Playground spriteTerminalEnabled />));
  expect(request.mock.calls[2][0].signal.aborted).toBe(true);
  expect(frame).not.toBeInTheDocument();
  expect(screen.queryByRole('button', {name: 'Refresh preview'})).toBeNull();
});
