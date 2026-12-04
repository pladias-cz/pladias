import {useState} from 'react';
import {Card, Spinner} from 'react-bootstrap';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
    DndContext,
    KeyboardSensor,
    PointerSensor,
    closestCenter,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core';
import {
    SortableContext,
    sortableKeyboardCoordinates,
    verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {restrictToVerticalAxis} from '@dnd-kit/modifiers';
import {type Taxon} from '@/models/Taxon';
import {useTranslation} from 'react-i18next';
import {getTaxonFirstChildren, moveTaxonBeforeSibling} from '@/services/taxonApi';
import {notifyApiError} from '@/stores/notificationStore';
import {useQueryErrorNotify} from '@/query/useQueryErrorNotify';
import {moveBefore} from '@/components/taxonAdmin/taxonOrdering';
import SortableChildRow from '@/components/taxonAdmin/SortableChildRow';

interface Props {
    taxon: Taxon;
}

export default function ChildrenOrderingCard({taxon}: Props) {
    const {t} = useTranslation();
    const queryClient = useQueryClient();

    // přímí potomci – bez cache (sekce J), při mountu znovu
    const {data: children = [], error} = useQuery({
        queryKey: ['taxonChildren', taxon.id],
        queryFn: () => getTaxonFirstChildren(taxon.id),
    });
    useQueryErrorNotify(error, t('taxon.ordering.loadFailed'));

    const [isUpdating, setIsUpdating] = useState(false);

    /** optimistický zápis pořadí potomků přímo do query cache */
    const setChildren = (next: Taxon[]) =>
        queryClient.setQueryData<Taxon[]>(['taxonChildren', taxon.id], next);

    const sensors = useSensors(
        useSensor(PointerSensor),
        useSensor(KeyboardSensor, {coordinateGetter: sortableKeyboardCoordinates}),
    );

    async function handleDragEnd({active, over}: DragEndEvent) {
        if (!over || active.id === over.id || isUpdating) return;
        const draggedId = active.id as number;
        const targetId = over.id as number;
        const prev = children;

        // optimisticky: vlož tažený před cíl (shodné s moveTaxonBeforeSibling)
        setChildren(moveBefore(prev, draggedId, targetId, (c) => c.id));
        setIsUpdating(true);

        try {
            await moveTaxonBeforeSibling(draggedId, targetId);
        } catch (e) {
            setChildren(prev); // rollback
            notifyApiError(e, t('taxon.ordering.reorderFailed'));
        } finally {
            setIsUpdating(false);
        }
    }

    return (
        <Card>
            <Card.Header>
                {t('taxon.ordering.title')}
                {isUpdating && <Spinner size="sm" className="ms-2" animation="border"/>}
            </Card.Header>

            <Card.Body>
                <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    modifiers={[restrictToVerticalAxis]}
                    onDragEnd={handleDragEnd}
                >
                    <SortableContext
                        items={children.map((c) => c.id)}
                        strategy={verticalListSortingStrategy}
                    >
                        {children.map((c) => (
                            <SortableChildRow key={c.id} child={c} disabled={isUpdating}/>
                        ))}
                    </SortableContext>
                </DndContext>
            </Card.Body>
        </Card>
    );
}
