import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { RequestCard } from './RequestCard.jsx';

const base = {
  id: '6750a1b2c3d4e5f6a7b8c9d0',
  title: 'Kitchen sink pipe leaking under the cabinet',
  description: 'Water drips from the joint under my kitchen sink.',
  category: { name: 'Plumbing', icon: 'drop' },
  urgency: 'today',
  status: 'open',
  budget: { min: 1000, max: 3000 },
  location: { area: 'F-10', city: 'Islamabad' },
  createdAt: new Date().toISOString(),
  offerCount: 2,
  lowestOffer: 1500,
  customer: { name: 'Ayesha S.' },
  images: [],
};

function renderCard(props) {
  return render(
    <MemoryRouter>
      <RequestCard request={base} {...props} />
    </MemoryRouter>
  );
}

describe('RequestCard', () => {
  it('links the whole card to the request', () => {
    renderCard();
    expect(screen.getByRole('link', { name: base.title })).toHaveAttribute('href', `/requests/${base.id}`);
  });

  it('shows the reference code, location, offers and budget', () => {
    renderCard();
    expect(screen.getByText('LF-B8C9D0')).toBeInTheDocument();
    expect(screen.getByText(/F-10, Islamabad/)).toBeInTheDocument();
    expect(screen.getByText(/2 offers, from Rs 1,500/)).toBeInTheDocument();
    expect(screen.getAllByText('Rs 1,000–3,000').length).toBeGreaterThan(0);
  });

  it('hides the customer name when asked', () => {
    renderCard({ showCustomer: false });
    expect(screen.queryByText(/Posted by/)).not.toBeInTheDocument();
  });

  it("shows the provider's own offer state", () => {
    renderCard({ request: { ...base, myOffer: { price: 1800, status: 'pending' } } });
    expect(screen.getByText(/Your offer Rs 1,800/)).toBeInTheDocument();
  });

  it('uses a custom target when given', () => {
    renderCard({ to: '/provider/jobs/1' });
    expect(screen.getByRole('link', { name: base.title })).toHaveAttribute('href', '/provider/jobs/1');
  });
});
