import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import HomeClient from '../../HomeClient';
import en from '@/app/playground/Playground.i18n/en.json';
import ru from '@/app/playground/Playground.i18n/ru.json';
import ProjectsPage from '../page';

// Keep the home layout real without loading unrelated blog renderers from the UI barrel.
jest.mock('@/shared/ui', () => ({
  BrandLockup: jest.requireActual('@/shared/ui/BrandLockup').BrandLockup,
}));

jest.mock('@/app/contexts/I18nContext', () => ({
  useI18n: () => ({
    t: (key: string) => {
      const messages = localStorage.getItem('app-language') === 'ru' ? ru : en;
      return messages[key as keyof typeof en] ?? (key === 'home.projects.title' ? 'Projects' : 'Uploader');
    },
  }),
}));

afterEach(() => localStorage.clear());

test('shows Playground as a regular Gravity UI project card with a plain description', () => {
  render(<ProjectsPage />);

  const uploader = screen.getByRole('link', { name: 'Uploader' });
  const playground = screen.getByRole('link', { name: 'Playground' });

  expect(playground.parentElement).toBe(uploader.parentElement);
  expect(playground.parentElement).toHaveClass('group-container');
  expect(playground.firstElementChild).toHaveClass('g-card', 'g-card_size_l', 'project-card');
  expect(playground.firstElementChild?.className).toBe(uploader.firstElementChild?.className);
  expect(playground).toHaveAttribute('href', '/projects/playground');
  expect(playground).toHaveAccessibleDescription('Cloud IDE for JavaScript, TypeScript, Python and Vite projects.');
  expect(screen.getByText('Playground', { exact: true })).toBeInTheDocument();
});

test('renders the same project links on the homepage and Projects page', () => {
  const home = render(<HomeClient />);
  const homeProjects = screen.getByRole('region', { name: 'Projects' });
  const card = within(homeProjects).getByRole('link', { name: 'Playground' });
  expect(card).toHaveAttribute('href', '/projects/playground');
  expect(card).toHaveAccessibleDescription(en['playground.cardDescription']);
  const projectLinks = (element: HTMLElement) =>
    within(element).getAllByRole('link').map((link) => link.getAttribute('href'));
  const homeLinks = projectLinks(homeProjects);
  home.unmount();

  render(<ProjectsPage />);
  expect(projectLinks(screen.getByRole('main'))).toEqual(homeLinks);
});

test('translates the Projects heading and Playground card together', () => {
  localStorage.setItem('app-language', 'ru');
  render(<ProjectsPage />);
  expect(screen.getByRole('heading', { name: 'Проекты' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Playground' })).toHaveAccessibleDescription(ru['playground.cardDescription']);
});
