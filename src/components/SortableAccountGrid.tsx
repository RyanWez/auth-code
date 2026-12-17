/**
 * Drag-to-reorder account grid (Super Admin only).
 * Lazy-loaded from App so regular users and the login/search views never
 * download @dnd-kit (~50KB) at all.
 */
import { useCallback, useState } from 'react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  DragOverlay,
  defaultDropAnimationSideEffects,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import AccountCard from './AccountCard';
import type { VaultAccountCode } from '../lib/storage';
import type { VaultViewMode } from '../lib/themeSettings';

function SortableAccountWrapper({
  account,
  serverOffsetMs,
  viewMode,
  onDelete,
  onExport,
  readOnly,
}: {
  account: VaultAccountCode;
  serverOffsetMs: number;
  viewMode: VaultViewMode;
  onDelete: (id: string) => void;
  onExport: (account: VaultAccountCode) => void;
  readOnly: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: account.id });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  if (isDragging) {
    return (
      <div
        ref={setNodeRef}
        style={style}
        className="opacity-35 scale-[0.98] border-2 border-dashed border-emerald-400/45 bg-emerald-500/5 rounded-2xl transition-all duration-200 pointer-events-none"
      >
        <div className="invisible">
          <AccountCard
            account={account}
            serverOffsetMs={serverOffsetMs}
            viewMode={viewMode}
            onDelete={onDelete}
            onExport={onExport}
            readOnly={readOnly}
          />
        </div>
      </div>
    );
  }

  return (
    <div ref={setNodeRef} style={style}>
      <AccountCard
        account={account}
        serverOffsetMs={serverOffsetMs}
        viewMode={viewMode}
        onDelete={onDelete}
        onExport={onExport}
        readOnly={readOnly}
        dragListeners={listeners as unknown as Record<string, unknown>}
        dragAttributes={attributes as unknown as Record<string, unknown>}
      />
    </div>
  );
}

export default function SortableAccountGrid({
  accounts,
  serverOffsetMs,
  viewMode,
  gridClass,
  onDelete,
  onExport,
  onReorder,
}: {
  accounts: VaultAccountCode[];
  serverOffsetMs: number;
  viewMode: VaultViewMode;
  gridClass: string;
  onDelete: (id: string) => void;
  onExport: (account: VaultAccountCode) => void;
  onReorder: (newItems: VaultAccountCode[]) => void;
}) {
  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { delay: 140, tolerance: 5 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveDragId(null);
      const { active, over } = event;
      if (over && active.id !== over.id) {
        const oldIndex = accounts.findIndex((i) => i.id === active.id);
        const newIndex = accounts.findIndex((i) => i.id === over.id);
        if (oldIndex === -1 || newIndex === -1) return;
        onReorder(arrayMove(accounts, oldIndex, newIndex));
      }
    },
    [accounts, onReorder]
  );

  const handleDragCancel = useCallback(() => {
    setActiveDragId(null);
  }, []);

  const draggedAccount = activeDragId
    ? accounts.find((a) => a.id === activeDragId) ?? null
    : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <SortableContext
        items={accounts.map((a) => a.id)}
        strategy={viewMode === 'compact' ? verticalListSortingStrategy : rectSortingStrategy}
      >
        <div className={gridClass}>
          {accounts.map((account) => (
            <SortableAccountWrapper
              key={account.id}
              account={account}
              serverOffsetMs={serverOffsetMs}
              viewMode={viewMode}
              onDelete={onDelete}
              onExport={onExport}
              readOnly={false}
            />
          ))}
        </div>
      </SortableContext>

      <DragOverlay
        dropAnimation={{
          sideEffects: defaultDropAnimationSideEffects({
            styles: { active: { opacity: '0.4' } },
          }),
        }}
      >
        {draggedAccount ? (
          <div className="shadow-2xl ring-2 ring-emerald-400/60 rounded-2xl scale-[1.02] cursor-grabbing">
            <AccountCard
              account={draggedAccount}
              serverOffsetMs={serverOffsetMs}
              viewMode={viewMode}
              onDelete={onDelete}
              onExport={onExport}
              readOnly={false}
              dragListeners={null}
              dragAttributes={null}
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
