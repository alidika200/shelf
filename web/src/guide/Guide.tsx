import { useState } from 'react';
import {
  BookPlus,
  CircleQuestionMark,
  ClipboardCheck,
  FolderHeart,
  LibraryBig,
  Search,
  Star,
  UserRound,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import { Link, useLocation } from 'react-router';
import type { Role } from '@book-library/shared';
import { Dialog } from '../components/Dialog';
import '../styles/guide.css';

type Step = {
  icon: LucideIcon;
  heading: string;
  text: string;
  to: string;
  link: string;
};

const findBook: Step = {
  icon: Search,
  heading: 'Find a book',
  text: 'Search the Library, or browse it by genre.',
  to: '/library',
  link: 'Open the Library',
};

const guestSteps: Step[] = [
  findBook,
  {
    icon: UserRound,
    heading: 'Keep track of your books',
    text: 'Create an account to save the books you read and love.',
    to: '/register',
    link: 'Create an account',
  },
  {
    icon: BookPlus,
    heading: 'Suggest a missing book',
    text: 'Once you are signed in, you can ask us to add it.',
    to: '/books/new',
    link: 'Suggest a book',
  },
];

const readerSteps: Step[] = [
  findBook,
  {
    icon: LibraryBig,
    heading: 'Add it to My books',
    text: 'Mark it as Want to read, Reading or Read.',
    to: '/my-books',
    link: 'Open My books',
  },
  {
    icon: FolderHeart,
    heading: 'Group books in Collections',
    text: 'Make your own groups in My books, and press the heart to save Favourites.',
    to: '/my-books',
    link: 'See your Collections',
  },
  {
    icon: Star,
    heading: 'Rate, review and reply',
    text: 'Open a book to share your thoughts or answer another reader.',
    to: '/library',
    link: 'Choose a book',
  },
];

const suggestBook: Step = {
  icon: BookPlus,
  heading: 'Suggest a missing book',
  text: 'Ask us to add it, then follow its progress in My suggestions.',
  to: '/books/new',
  link: 'Suggest a book',
};

// Books from volunteers and admins skip the queue, so there is no suggestion to follow.
const addBook: Step = {
  icon: BookPlus,
  heading: 'Add a missing book',
  text: 'Books you add go straight into the Library.',
  to: '/books/new',
  link: 'Add a book',
};

const reviewQueue: Step = {
  icon: ClipboardCheck,
  heading: 'Check readers’ suggestions',
  text: 'Approve or reject them in the Review queue.',
  to: '/review-queue',
  link: 'Open the Review queue',
};

const people: Step = {
  icon: UsersRound,
  heading: 'Choose volunteers',
  text: 'In People, choose readers to help run the Library.',
  to: '/people',
  link: 'Open People',
};

function Steps({
  steps,
  level: Heading,
  close,
}: {
  steps: Step[];
  level: 'h3' | 'h4';
  close: () => void;
}) {
  const location = useLocation();
  // Come back to the same page after creating an account, as the header link does.
  const authState = ['/register', '/login'].includes(location.pathname)
    ? location.state
    : { returnTo: location.pathname + location.search };

  return (
    // Safari stops announcing a list once its markers are hidden, unless it has an explicit role.
    <ol className="guide-steps" role="list">
      {steps.map(({ icon: Icon, heading, text, to, link }) => (
        <li key={heading}>
          <span className="guide-icon">
            <Icon size={19} aria-hidden />
          </span>
          <div>
            <Heading>{heading}</Heading>
            <p>{text}</p>
            <Link
              className="text-link"
              to={to}
              state={to === '/register' ? authState : undefined}
              onClick={close}
            >
              {link}
            </Link>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** A help button that explains the app for the viewer's role. `null` is a guest. */
export function Guide({ role }: { role: Role | null }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const moderator = role === 'VOLUNTEER' || role === 'ADMIN';

  return (
    <>
      <button
        type="button"
        className="icon-button guide-button"
        aria-label="How Shelf works"
        title="How Shelf works"
        aria-haspopup="dialog"
        onClick={(event) => {
          // A closing dialog returns focus to whatever had it before. Safari does not focus
          // a button when it is clicked, so without this the reader would lose their place.
          event.currentTarget.focus();
          setOpen(true);
        }}
      >
        <CircleQuestionMark aria-hidden />
      </button>
      {open && (
        <Dialog title="How Shelf works" close={close}>
          <Steps
            level="h3"
            close={close}
            steps={role ? [...readerSteps, moderator ? addBook : suggestBook] : guestSteps}
          />
          {moderator && (
            <>
              <h3 className="guide-role">{role === 'ADMIN' ? 'As an admin' : 'As a volunteer'}</h3>
              <Steps
                level="h4"
                close={close}
                steps={role === 'ADMIN' ? [reviewQueue, people] : [reviewQueue]}
              />
            </>
          )}
        </Dialog>
      )}
    </>
  );
}
