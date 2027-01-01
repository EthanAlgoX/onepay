import { hydrateRoot } from 'react-dom/client';
import { Site } from './Site';

const root = document.getElementById('site')!;
hydrateRoot(root, <Site path={root.dataset.page!} />);
