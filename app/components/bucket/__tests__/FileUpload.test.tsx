import '@testing-library/jest-dom';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {Provider, ToasterProvider, Toaster} from '@gravity-ui/uikit';
import {I18nProvider} from '@/app/contexts/I18nContext';
import {uploadFile} from '@/lib/yandexStorage';
import FileUpload from '../FileUpload';

jest.mock('@/lib/yandexStorage', () => ({uploadFile: jest.fn()}));
jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({order: async () => ({data: []})}),
      insert: () => ({select: () => ({single: async () => ({data: {id: 'saved'}})})}),
    }),
  },
}));

it('opens a hidden multi-file input, appends, removes and retries only the failed upload', async () => {
  Object.assign(window, {
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    matchMedia: () => ({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
    }),
  });
  Object.assign(URL, {createObjectURL: jest.fn(() => 'blob:test'), revokeObjectURL: jest.fn()});
  const close = jest.fn();
  render(
    <Provider theme="light" scoped>
      <ToasterProvider toaster={new Toaster()}>
        <I18nProvider>
          <FileUpload owner="me" names={[]} close={close} refresh={jest.fn()} />
        </I18nProvider>
      </ToasterProvider>
    </Provider>,
  );
  const choose = await screen.findByRole('button', {name: 'Choose files'});
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
  expect(input).not.toBeVisible();
  expect(input.multiple).toBe(true);
  expect(input.accept).toBe('image/*');
  const open = jest.spyOn(input, 'click');
  fireEvent.click(choose);
  expect(open).toHaveBeenCalledTimes(1);
  const [a, b, c] = ['first.png', 'second.png', 'third.png'].map(
    (name) => new File(['test'], name, {type: 'image/png'}),
  );
  fireEvent.change(input, {target: {files: [a, b]}});
  fireEvent.click(screen.getByRole('button', {name: 'Add more'}));
  expect(open).toHaveBeenCalledTimes(2);
  fireEvent.change(input, {target: {files: [b, c]}});
  expect(screen.getAllByText('second.png')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', {name: 'Remove third.png from the list'}));
  expect(screen.queryByText('third.png')).toBeNull();
  expect(uploadFile).not.toHaveBeenCalled();
  const success = {data: {path: 'profiles/me/photo.png'}, error: null};
  jest
    .mocked(uploadFile)
    .mockResolvedValueOnce(success)
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(success);
  fireEvent.click(screen.getByRole('button', {name: 'Upload'}));
  const retry = await screen.findByRole('button', {name: 'Retry'});
  expect(screen.queryByText('first.png')).toBeNull();
  expect(screen.getByText('second.png')).toBeVisible();
  fireEvent.click(retry);
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(jest.mocked(uploadFile).mock.calls.map(([f]) => f.name)).toEqual([a.name, b.name, b.name]);
});
