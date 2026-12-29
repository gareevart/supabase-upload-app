import '@testing-library/jest-dom';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {ThemeProvider} from '@gravity-ui/uikit';
import {I18nProvider} from '@/app/contexts/I18nContext';
import type {ProjectInfo} from '@/lib/playground/projects';
import ProjectList from '../ProjectList';

jest.mock('@gravity-ui/navigation', () => {
  const Slot = ({children}: React.PropsWithChildren) => <div>{children}</div>;
  return {ActionBar: Object.assign(Slot, {Section: Slot, Group: Slot, Item: Slot})};
});
jest.mock('@/features/favorites/ui/FavoriteToggleButton', () => ({FavoriteToggleButton: () => null}));

const first: ProjectInfo = {id: 'default', name: 'My first project', type: 'react', updatedAt: null, revision: null};
const next: ProjectInfo = {
  id: 'ed4e7042-496b-49c1-93c8-bfbf240f5922', name: 'Dashboard', type: 'html',
  updatedAt: '2026-12-29T20:11:05Z', revision: null,
};
beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window, 'ResizeObserver', {configurable: true, value: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }});
  Object.defineProperty(window, 'matchMedia', {configurable: true, value: () => ({
    matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn(),
    addListener: jest.fn(), removeListener: jest.fn(),
  })});
});

function setup(projects = [first, next], local = false) {
  const success = () => jest.fn().mockResolvedValue(undefined);
  const handlers = {onCreate: success(), onRename: success(), onDuplicate: success(),
    onDelete: success(), onDownload: success(), onImport: success()};
  render(<ThemeProvider theme="light" scoped><I18nProvider>
    <ProjectList projects={projects} local={local} {...handlers} />
  </I18nProvider></ThemeProvider>);
  return handlers;
}

const button = (name: string) => screen.getByRole('button', {name});
const field = () => screen.getByRole('textbox', {name: 'Project name'});
const changeName = (value: string) => fireEvent.change(field(), {target: {value}});
const menu = async (name: string, project = first) => {
  fireEvent.click(button('Actions for ' + project.name));
  const item = await screen.findByRole('menuitem', {name});
  await act(async () => { fireEvent.click(item); });
};
const submit = async (name: string) => {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name}));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
};

it('links to each project and filters by name without removing other projects', () => {
  setup();
  expect(screen.getByRole('link', {name: first.name})).toHaveAttribute('href', '/projects/workspace/default');
  expect(screen.getByRole('link', {name: next.name})).toHaveAttribute('href', '/projects/workspace/' + next.id);
  const search = screen.getByRole('searchbox', {name: 'Search projects'});
  fireEvent.change(search, {target: {value: ' dASH '}});
  expect(screen.getByText('HTML')).toBeInTheDocument();
  expect(screen.queryByText(first.name)).toBeNull();
  fireEvent.change(search, {target: {value: 'absent'}});
  expect(screen.getByText('No matching projects')).toBeVisible();
  fireEvent.click(button('Clear search'));
  expect(screen.getByText(first.name)).toBeInTheDocument();
});

it('labels a guest draft, allows creation from the empty state and retains input on failure', async () => {
  const {onCreate} = setup([], true);
  expect(screen.getByText('No projects yet')).toBeVisible();
  expect(screen.getByText(/only in this browser tab/)).toBeVisible();
  fireEvent.click(button('Create project'));
  expect(button('Create')).toBeDisabled();
  changeName('folder/path');
  expect(button('Create')).toBeDisabled();
  changeName('  Пример  ');
  onCreate.mockRejectedValueOnce(new Error('Storage unavailable'));
  fireEvent.click(button('Create'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Storage unavailable');
  expect(field()).toHaveValue('  Пример  ');
  await submit('Create');
  expect(onCreate).toHaveBeenLastCalledWith('Пример');
});

it('prevents case-insensitive collisions and proposes an unused name for duplication', async () => {
  const {onRename, onDuplicate} = setup([first, next, {...next, id: 'copy', name: 'Copy of Dashboard'}]);
  await menu('Rename');
  expect(field()).toHaveValue(first.name);
  changeName('dashboard');
  expect(within(screen.getByRole('dialog')).getByRole('button', {name: 'Rename'})).toBeDisabled();
  changeName('Renamed');
  await submit('Rename');
  expect(onRename).toHaveBeenCalledWith(first, 'Renamed');
  await menu('Duplicate', next);
  expect(field()).toHaveValue('Copy of Dashboard 2');
  await submit('Duplicate');
  expect(onDuplicate).toHaveBeenCalledWith(next, 'Copy of Dashboard 2');
});

it('downloads the selected project without opening it', async () => {
  const {onDownload} = setup();
  await menu('Download ZIP', next);
  expect(onDownload).toHaveBeenCalledWith(next);
  await menu('Delete');
  expect(screen.getByRole('dialog')).toHaveTextContent(first.name);
  await submit('Cancel');
});

it('deletes only after confirmation', async () => {
  const {onDelete} = setup();
  await menu('Delete');
  expect(screen.getByRole('dialog')).toHaveTextContent(first.name);
  fireEvent.click(button('Cancel'));
  expect(onDelete).not.toHaveBeenCalled();
  await menu('Delete');
  await submit('Delete');
  expect(onDelete).toHaveBeenCalledTimes(1);
  expect(onDelete).toHaveBeenCalledWith(first);
});

it('suggests a name for ZIP and GitHub imports and permits overriding it', async () => {
  const {onImport} = setup();
  fireEvent.click(button('Import'));
  const zip = new File(['zip'], 'example.zip', {type: 'application/zip'});
  fireEvent.change(screen.getByLabelText('ZIP file', {selector: 'input[type="file"]'}), {target: {files: [zip]}});
  expect(field()).toHaveValue('example');
  changeName('Local project');
  await submit('Import');
  expect(onImport).toHaveBeenCalledWith('Local project', zip);
  fireEvent.click(button('Import'));
  fireEvent.click(screen.getByRole('radio', {name: 'GitHub'}));
  const url = 'https://github.com/owner/sample.git';
  fireEvent.change(screen.getByRole('textbox', {name: 'Public GitHub repository URL'}), {target: {value: url}});
  expect(field()).toHaveValue('sample');
  await submit('Import');
  expect(onImport).toHaveBeenLastCalledWith('sample', url);
});
