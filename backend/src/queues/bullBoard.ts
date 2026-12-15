import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { emailQueue } from './emailQueue';

export const BULL_BOARD_BASE_PATH = '/admin/queues';

export function createBullBoardRouter() {
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath(BULL_BOARD_BASE_PATH);

  createBullBoard({
    queues: [new BullMQAdapter(emailQueue)],
    serverAdapter,
    options: {
      uiConfig: {
        boardTitle: 'ReachInbox Email Queue',
      },
    },
  });

  return serverAdapter.getRouter();
}
