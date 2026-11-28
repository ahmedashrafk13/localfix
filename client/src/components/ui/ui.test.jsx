import { PlusIcon } from '@phosphor-icons/react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { Badge, RequestStatusBadge } from './Badge.jsx';
import { Button, ButtonLink, IconButton } from './Button.jsx';
import { StatStrip } from './Card.jsx';
import { ChoiceChips, Field, Input, Toggle } from './Field.jsx';
import { EmptyState, InlineAlert } from './States.jsx';

describe('Button', () => {
  it('fires onClick and defaults to type="button" so it never submits a form by accident', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn).toHaveAttribute('type', 'button');
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('is disabled and busy while loading', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Pay now
      </Button>
    );
    const btn = screen.getByRole('button', { name: 'Pay now' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('renders the accent variant for the key action', () => {
    render(
      <Button variant="accent" icon={PlusIcon}>
        Post a request
      </Button>
    );
    expect(screen.getByRole('button', { name: 'Post a request' }).className).toMatch(/bg-accent/);
  });

  it('ButtonLink renders a router link', () => {
    render(
      <MemoryRouter>
        <ButtonLink to="/post-request">Post a request</ButtonLink>
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: 'Post a request' })).toHaveAttribute('href', '/post-request');
  });

  it('IconButton has an accessible name and caps the badge at 99+', () => {
    render(<IconButton icon={PlusIcon} label="Notifications" badge={150} />);
    const btn = screen.getByRole('button', { name: 'Notifications' });
    expect(btn).toHaveTextContent('99+');
  });
});

describe('Field', () => {
  it('associates the label, help text and error with the control', () => {
    render(
      <Field label="Email address" help="We never share it" error="Enter a valid email" required>
        {(props) => <Input type="email" {...props} />}
      </Field>
    );
    const input = screen.getByLabelText(/Email address/);
    expect(input).toBeRequired();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a valid email');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email');
    // Help text is replaced by the error, not shown alongside it.
    expect(screen.queryByText('We never share it')).not.toBeInTheDocument();
  });
});

describe('Toggle', () => {
  it('is a switch that reports and changes its state', async () => {
    const onChange = vi.fn();
    render(<Toggle label="Email me about new offers" checked={false} onChange={onChange} />);
    const sw = screen.getByRole('switch', { name: 'Email me about new offers' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('ChoiceChips', () => {
  it('works as a keyboard-reachable radio group', async () => {
    const onChange = vi.fn();
    const options = [
      { value: 'today', label: 'Today' },
      { value: 'emergency', label: 'Emergency' },
    ];
    render(<ChoiceChips legend="Urgency" name="urgency" options={options} value="today" onChange={onChange} />);
    expect(screen.getByRole('radio', { name: 'Today' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'Emergency' }));
    expect(onChange).toHaveBeenCalledWith('emergency');
  });
});

describe('Badges', () => {
  it('maps request statuses to labelled badges', () => {
    const { rerender } = render(<RequestStatusBadge status="assigned" />);
    expect(screen.getByText('Provider hired')).toBeInTheDocument();
    rerender(<RequestStatusBadge status="assigned" short />);
    expect(screen.getByText('In progress')).toBeInTheDocument();
  });

  it('falls back to a neutral tone for unknown tones', () => {
    render(<Badge tone="nope">Draft</Badge>);
    expect(screen.getByText('Draft').className).toMatch(/bg-surface-3/);
  });
});

describe('StatStrip', () => {
  it('renders KPIs as a description list', () => {
    render(
      <StatStrip
        items={[
          { label: 'Jobs in progress', value: 3 },
          { label: 'Completed jobs', value: 12 },
        ]}
      />
    );
    expect(screen.getByText('Jobs in progress').tagName).toBe('DT');
    expect(screen.getByText('12').tagName).toBe('DD');
  });
});

describe('States', () => {
  it('danger alerts are announced', () => {
    render(
      <InlineAlert tone="danger" title="Payment failed">
        Your card was declined.
      </InlineAlert>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Payment failed');
  });

  it('EmptyState shows its call to action', () => {
    render(<EmptyState title="No active requests" action={<button type="button">Post a request</button>} />);
    expect(screen.getByRole('heading', { name: 'No active requests' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post a request' })).toBeInTheDocument();
  });
});
