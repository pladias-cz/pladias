import {useSortable} from '@dnd-kit/sortable';
import {CSS} from '@dnd-kit/utilities';
import {useTranslation} from 'react-i18next';
import {Link} from 'react-router-dom';
import {type Taxon} from '@/models/Taxon';

interface Props {
    child: Taxon;
    disabled: boolean;
}

type Sortable = ReturnType<typeof useSortable>;

/**
 * Rukojeť pro tažení řádku – jediný aktivátor dragu (dnd-kit „activator node“):
 * nese `listeners` i `tabIndex`, takže se řádek dá posunout i z klávesnice (šipky).
 * Zbytek řádku zůstává běžný klik – odkaz na detail taxonu.
 */
function DragHandle({
    disabled,
    setActivatorNodeRef,
    attributes,
    listeners,
    label,
}: {
    disabled: boolean;
    setActivatorNodeRef: Sortable['setActivatorNodeRef'];
    attributes: Sortable['attributes'];
    listeners: Sortable['listeners'];
    label: string;
}) {
    const {role: _role, ...buttonProps} = attributes; // <button> má vlastní implicitní roli
    return (
        <button
            type="button"
            ref={setActivatorNodeRef}
            disabled={disabled}
            {...buttonProps}
            {...listeners}
            className="btn btn-sm btn-link text-secondary p-0 border-0 flex-shrink-0"
            style={{cursor: disabled ? 'not-allowed' : 'grab', lineHeight: 1}}
            aria-label={label}
            title={label}
        >
            <i className="bi bi-grip-vertical"/>
        </button>
    );
}

/** Jeden řádek seznamu potomků – přemisťuje se pouze tažením za rukojeť (dnd-kit, vestavěný auto-scroll). */
export default function SortableChildRow({child, disabled}: Props) {
    const {t} = useTranslation();
    const {
        attributes,
        setNodeRef,
        setActivatorNodeRef,
        listeners,
        transform,
        transition,
        isDragging,
        isOver,
    } = useSortable({id: child.id, disabled});

    // aktivátor (tabIndex + listeners) patří rukojeti, ne celému řádku;
    // na řádku zůstává role a aria popisky, aby čtečka četla celý řádek jako položku seznamu
    const {tabIndex: _tabIndex, ...rowAttributes} = attributes;

    return (
        <div
            ref={setNodeRef}
            style={{
                transform: CSS.Translate.toString(transform),
                transition,
                position: 'relative',
                zIndex: isDragging ? 1 : undefined,
            }}
            {...rowAttributes}
            className={`p-2 mb-1 border rounded d-flex align-items-center gap-2 bg-body ${isDragging ? 'bg-light border-primary' : ''}`}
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
            <DragHandle
                disabled={disabled}
                setActivatorNodeRef={setActivatorNodeRef}
                attributes={attributes}
                listeners={listeners}
                label={t('taxon.ordering.dragHandle')}
            />
            <Link
                to={`/user/taxaAdministration/${child.id}`}
                className="text-decoration-none flex-grow-1"
            >
                {child.nameLat}
            </Link>
        </div>
    );
}
