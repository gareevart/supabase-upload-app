import {render, screen} from '@testing-library/react';
import {WidgetPreviewCard} from '../WidgetPreviewCard';
const mockSave = jest.fn().mockResolvedValue(null);
const mockSandbox = jest.fn();
jest.mock('@gravity-ui/uikit', () => ({
  Text: ({children}:any) => <span>{children}</span>,
  Label: ({children}:any) => <span>{children}</span>,
  Link: ({children}:any) => <a>{children}</a>,
  Disclosure: ({children}:any) => <div>{children}</div>,
  Button: ({children,onClick}:any) => <button onClick={onClick}>{children}</button>,
}));
jest.mock('@/app/contexts/I18nContext', () => ({useI18n: () => ({t:(key:string)=>key})}));
jest.mock('@/features/widget-runtime/ui/WidgetSandbox', () => ({
  WidgetSandbox: (props:unknown) => {mockSandbox(props);return null;},
}));
jest.mock('../../model/useSaveWidget', () => ({
  useSaveWidget: () => ({saveWidget:mockSave,isSaving:false,savedWidget:{id:'saved-widget-fixture'}}),
}));

it('keeps account rights and persisted storage out of chat preview even after saving', () => {
  render(<WidgetPreviewCard widget={{
    html:'<html><body>Counter</body></html>',
    manifest:{title:'Counter',permissions:['profile','gallery','camera','storage']},
  }}/>);
  expect(mockSandbox).toHaveBeenCalledWith(expect.objectContaining({grantedPermissions:['storage']}));
  expect(mockSandbox.mock.lastCall[0]).not.toHaveProperty('widgetId');
  expect(screen.getByText('widgetPreview.previewNoAccess')).toBeInTheDocument();
});
