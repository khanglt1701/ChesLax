import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { getRole } from './roles';
import { WerewolfPage } from './WerewolfPage';

describe('chia bài Ma Sói offline', () => {
  beforeEach(() => sessionStorage.clear());

  it('không cho bắt đầu khi tổng bài chưa khớp', () => {
    render(
      <MemoryRouter>
        <WerewolfPage random={() => 0.999} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Tăng số người' }));
    expect(screen.getByText(/9\/9|Tổng bài: 8\/9/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bắt đầu chia bài' })).toBeDisabled();
  });

  it('bốc bài, lật vai trò, rồi ẩn và không quay lại người trước', () => {
    render(
      <MemoryRouter>
        <WerewolfPage random={() => 0.999} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu chia bài' }));
    expect(screen.getByText('Đến lượt bạn bốc bài')).toBeInTheDocument();
    expect(screen.getByText('Đã bốc 0/8 lá bài')).toBeInTheDocument();
    expect(screen.queryByText('Đây là vai trò của bạn')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Bốc bài' }));
    expect(screen.getByText('Đây là vai trò của bạn')).toBeInTheDocument();
    const reveal = screen.getByTestId('werewolf-reveal-info');
    expect(reveal).toHaveTextContent(getRole('werewolf').name);
    expect(reveal).toHaveTextContent('Phe Ma Sói');
    expect(reveal).toHaveTextContent(getRole('werewolf').description);

    fireEvent.click(screen.getByRole('button', { name: 'Úp bài và chuyển người tiếp theo' }));
    expect(screen.getByText('Đã bốc 1/8 lá bài')).toBeInTheDocument();
    expect(screen.getByText('Đến lượt bạn bốc bài')).toBeInTheDocument();
    expect(screen.queryByTestId('werewolf-reveal-info')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /người trước/i })).not.toBeInTheDocument();
  });

  it('kết thúc khi mọi người đã bốc', () => {
    render(
      <MemoryRouter>
        <WerewolfPage random={() => 0.5} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu chia bài' }));
    for (let i = 0; i < 8; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Bốc bài' }));
      fireEvent.click(screen.getByRole('button', { name: 'Úp bài và chuyển người tiếp theo' }));
    }
    expect(screen.getByText('Tất cả đã nhận vai trò')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Chơi ván mới' })).toBeInTheDocument();
  });
});
