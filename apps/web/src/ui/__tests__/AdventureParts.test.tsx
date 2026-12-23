import './cleanup';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AdventureCard } from '../components/AdventureCard';
import { AskCard } from '../components/AskCard';
import { ChoiceCard } from '../components/ChoiceCard';
import { CopyField } from '../components/CopyField';
import { Cover } from '../components/Cover';
import { StatusLine } from '../layout/StatusLine';

const line = 'For 3 to 6 characters of level 1';

describe('a cover', () => {
  it('draws the plate again when the image does not load, and tries a new image', () => {
    const onImageError = vi.fn();
    const { container, rerender } = render(
      <Cover name="The Drowned Bell" line={line} image="/a.png" onImageError={onImageError} />,
    );
    const image = () => container.querySelector('img');
    expect(screen.queryByText('The Drowned Bell')).toBeNull();
    const first = image();
    if (first === null) throw new Error('no image');
    fireEvent.error(first);
    expect(onImageError).toHaveBeenCalledOnce();
    expect(image()).toBeNull();
    expect(screen.getByText('The Drowned Bell')).toBeVisible();
    rerender(<Cover name="The Drowned Bell" line={line} image="/b.png" />);
    expect(image()).toHaveAttribute('src', '/b.png');
  });
});

describe('an adventure card', () => {
  it('has one link named after the adventure, with the rest as its description', () => {
    render(
      <AdventureCard
        name="The Drowned Bell"
        line={line}
        description="A bell tolls under the mere."
        badges={<span>Playing</span>}
        link={<a href="/adventures/1" />}
      />,
    );
    const card = screen.getByRole('link', { name: 'The Drowned Bell' });
    expect(card).toHaveAttribute('href', '/adventures/1');
    expect(card).toHaveAccessibleDescription(/For 3 to 6.*A bell tolls under the mere\.\s*Playing/);
    expect(screen.getAllByText('The Drowned Bell')).toHaveLength(1);
  });

  it('says the name and the party line once, with an image and after the image fails', () => {
    const { container } = render(
      <AdventureCard name="The Kiln" line={line} image="/a.png" link={<a href="/adventures/2" />} />,
    );
    expect(screen.getByRole('link', { name: 'The Kiln' })).toHaveAccessibleDescription(/For 3 to 6/);
    const image = container.querySelector('img');
    if (image === null) throw new Error('no image');
    fireEvent.error(image);
    expect(screen.getByRole('link', { name: 'The Kiln' })).toBeVisible();
    expect(screen.getAllByText('The Kiln')).toHaveLength(1);
    expect(screen.getAllByText(line)).toHaveLength(1);
  });
});

describe('a choice card', () => {
  it('describes its button with the sentences and, when unavailable, the reason', () => {
    render(
      <ChoiceCard
        title="Roll a party"
        icon="users"
        note="This adventure is written for levels 3 to 5."
        disabled
        disabledReason="The adventure has already begun."
        onClick={() => {}}
      >
        The game rolls a party.
      </ChoiceCard>,
    );
    const description = expect(screen.getByRole('button', { name: 'Roll a party' }));
    description.toHaveAccessibleDescription(/The game rolls a party\. ?This adventure is written/);
    description.toHaveAccessibleDescription(/The adventure has already begun\./);
  });
});

describe('a copy field', () => {
  it('selects the whole link on focus and leaves the copying to the screen', async () => {
    const onCopy = vi.fn();
    const user = userEvent.setup();
    render(
      <CopyField
        value="https://a.example/join/1"
        label="Invite link"
        copyLabel="Copy link"
        onCopy={onCopy}
      />,
    );
    await user.tab();
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Invite link' });
    expect(field).toHaveFocus();
    expect(field.selectionEnd).toBe(field.value.length);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(onCopy).toHaveBeenCalledOnce();
  });
});

describe('an ask card', () => {
  const question = 'Ana wants to restore a save.';

  it('interrupts a screen reader with the question and takes no focus', () => {
    render(<AskCard answers={[{ label: 'Agree', onClick: () => {} }]}>{question}</AskCard>);
    expect(screen.getByRole('group', { name: question })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(question);
    expect(document.body).toHaveFocus();
  });

  it('announces the second line with the question', () => {
    render(<AskCard detail="Let them in only if you've heard from Ben.">{question}</AskCard>);
    expect(screen.getByRole('alert')).toHaveTextContent(/restore a save\..*heard from Ben\./);
  });

  it('holds the other answer while one is sent', async () => {
    const other = vi.fn();
    const user = userEvent.setup();
    render(
      <AskCard
        sending={0}
        answers={[
          { label: 'Agree', onClick: () => {} },
          { label: 'Keep playing', onClick: other },
        ]}
      >
        {question}
      </AskCard>,
    );
    expect(screen.getByRole('button', { name: 'Agree' })).toHaveAttribute('aria-busy', 'true');
    await user.click(screen.getByRole('button', { name: 'Keep playing' }));
    expect(other).not.toHaveBeenCalled();
  });

  it('takes the focus of an answer whose buttons go, and announces who is left', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <AskCard answers={[{ label: 'Agree', onClick: () => {} }]}>{question}</AskCard>,
    );
    const status = screen.getByRole('status');
    await user.tab();
    await user.keyboard('{Enter}');
    rerender(<AskCard progress="Waiting for Cy to agree.">{question}</AskCard>);
    expect(screen.getByRole('group', { name: question })).toHaveFocus();
    expect(screen.getByRole('status')).toBe(status);
    expect(status).toHaveTextContent('Waiting for Cy to agree.');
  });
});

describe('a status line', () => {
  it('keeps one live region while the sentence comes and goes, and drops the button with it', () => {
    const action = { label: 'Stop', onClick: () => {} };
    const { rerender } = render(<StatusLine announce="status" action={action} />);
    const region = screen.getByRole('status');
    expect(screen.queryByRole('button')).toBeNull();
    rerender(
      <StatusLine announce="status" action={action}>
        Walking to the guardroom.
      </StatusLine>,
    );
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('Walking to the guardroom.');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeVisible();
  });

  it('announces a refusal that takes the place of a hint', () => {
    const { rerender } = render(<StatusLine>Walk to the guardroom.</StatusLine>);
    const region = screen.getByRole('status');
    expect(region).toBeEmptyDOMElement();
    rerender(<StatusLine announce="status">Cy moved the party first.</StatusLine>);
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('Cy moved the party first.');
    expect(screen.getAllByText('Cy moved the party first.')).toHaveLength(1);
  });

  it('takes the focus of a button that goes after a press', async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(
      <StatusLine action={{ label: 'Stop', onClick: () => {} }}>Walking to the guardroom.</StatusLine>,
    );
    await user.tab();
    await user.keyboard('{Enter}');
    rerender(<StatusLine />);
    expect(container.querySelector('[data-status-line]')).toHaveFocus();
  });
});
