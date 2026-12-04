import {useSortable} from '@dnd-kit/sortable';
import {CSS} from '@dnd-kit/utilities';
import {Link} from 'react-router-dom';
import {type Taxon} from '@/models/Taxon';

interface Props {
    child: Taxon;
    disabled: boolean;
}

/** Jeden řádek seznamu potomků – tažitelný přes dnd-kit (vestavěný auto-scroll). */
export default function SortableChildRow({child, disabled}: Props) {
    const {attributes, listeners, setNodeRef, transform, transition, isDragging, isOver} =
        useSortable({id: child.id, disabled});

    return (
        <div
            ref={setNodeRef}
            style={{
                transform: CSS.Translate.toString(transform),
                transition,
                position: 'relative',
                zIndex: isDragging ? 1 : undefined,
                cursor: disabled ? 'not-allowed' : 'move',
            }}
            {...attributes}
            {...listeners}
            className={`p-2 mb-1 border rounded d-flex align-items-center gap-2 ${isDragging ? 'bg-light' : ''}`}
        >
            {/* indikátor kam položka padne */}
            {isOver && !isDragging && (
                <div
                    style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        height: 4,
                        backgroundColor: 'blue',
                        zIndex: 10,
                    }}
                />
            )}
            <Link
                to={`/user/taxaAdministration/${child.id}`}
                onPointerDown={(e) => e.stopPropagation()} /* klik ≠ drag; odkaz projde */
                className="text-decoration-none"
            >
                {child.nameLat}
            </Link>
        </div>
    );
}
