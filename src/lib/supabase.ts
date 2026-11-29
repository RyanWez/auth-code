import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Missing Supabase environment variables');
}

/**
 * In-memory promise queue mutex for Supabase Auth token locking.
 * Avoids Firefox / Zen / multi-tab Navigator LockManager failures
 * ("Acquiring an exclusive Navigator LockManager lock ... immediately failed").
 */
const lockQueues = new Map<string, Promise<unknown>>();

async function inMemoryAuthLock<R>(
    name: string,
    _acquireTimeout: number,
    fn: () => Promise<R>
): Promise<R> {
    const previous = lockQueues.get(name) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const tail = previous.then(() => gate);
    lockQueues.set(name, tail);

    await previous;
    try {
        return await fn();
    } finally {
        release();
        if (lockQueues.get(name) === tail) {
            lockQueues.delete(name);
        }
    }
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
        persistSession: true,
        storage: window.localStorage,
        lock: inMemoryAuthLock,
    },
});
