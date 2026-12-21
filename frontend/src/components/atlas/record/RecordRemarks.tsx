import {Card, Col, Row} from 'react-bootstrap';
import {useCallback, useLayoutEffect, useRef} from 'react';
import {useTranslation} from 'react-i18next';
import {useInstanceConfig} from '@/context/InstanceConfigContext';
import type {RecordPladiasFull} from '@/models/RecordPladiasFull';
import RecordReadonlyField from '@/components/atlas/record/RecordReadonlyField';
import RecordInlineField from '@/components/atlas/record/RecordInlineField';
import MultiSelectEdit from '@/components/atlas/record/MultiSelectEdit';
import type {MultiValueOption} from '@/models/MultiValueOption';
import {getUnassignedHerbaria} from '@/services/recordApi';
import {useOptimisticRecord, useRecordPermissions} from '.';

interface RecordRemarksProps {
    record: RecordPladiasFull;
    onFieldUpdated?: (newTimestamp: number) => void;
}


export default function RecordRemarks({record, onFieldUpdated}: RecordRemarksProps) {
    const {t} = useTranslation();
    // Dopočtený fytochorion a aproximace nadmořské výšky se odvozují z mapového
    // pole/quadrantu, který v ne-cevnaté instanci není řešen – v Technickém info
    // se proto nezobrazují.
    const {isVascular} = useInstanceConfig();
    const scrollRef = useRef<number>(0);

    // Lokální (optimistická) kopie záznamu pro inline editace (timestamp se propaguje z backendu)
    const {localRecord, setLocalRecord} = useOptimisticRecord(record);

    // Scroll position preservation on re-render
    useLayoutEffect(() => {
        // Save current scroll position before potential re-render
        scrollRef.current = window.scrollY;
    }, [localRecord]);

    // Restore scroll position after re-render
    useLayoutEffect(() => {
        window.scrollTo(0, scrollRef.current);
    }, [localRecord]);

    const {canEditCommonFields: canEdit, canEditOriginalId} = useRecordPermissions(localRecord);

    // Načítání voleb pro MultiValueEdit (memoizované kvůli deps efektu v komponentě)
    const loadHerbariumOptions = useCallback(() => getUnassignedHerbaria(localRecord.id), [localRecord.id]);

    const hasRemarks = [
        localRecord.remarkExcerption,
        localRecord.remarkOther,
        localRecord.remarkDoubt,
        localRecord.environment,
        localRecord.detrev,
    ].some(value => value?.trim());

    // Handler for SOURCE field update - only updates local state, no API call
    const handleSourceSave = (data: { updatedValue: string | null, newTimestamp: number }) => {
        setLocalRecord((prev: RecordPladiasFull) => ({
            ...prev,
            source: data.updatedValue,
            lastEditTimestampNum: data.newTimestamp
        }));
        // Propagate timestamp update to parent
        onFieldUpdated?.(data.newTimestamp);
    };

    // Handler for ORIGINALID field update - only updates local state, no API call
    const handleOriginalIdSave = (data: { updatedValue: string | null, newTimestamp: number }) => {
        setLocalRecord((prev: RecordPladiasFull) => ({
            ...prev,
            originalId: data.updatedValue,
            lastEditTimestampNum: data.newTimestamp
        }));
        // Propagate timestamp update to parent
        onFieldUpdated?.(data.newTimestamp);
    };

    return (
        <Row className="mb-3">
            <Col>
                <Card>
                    <Card.Header>
                        <strong>Doplňkové informace</strong>
                    </Card.Header>
                    <Card.Body>
                        <h5>Příznaky pro mapu</h5>
                        <RecordReadonlyField label={t('record.includedInMap')}
                                             content={
                                                 localRecord.includedInMap
                                                     ? <i className="bi bi-check text-success"></i>
                                                     : <i className="bi bi-x text-danger"></i>
                                             }/>
                        <RecordReadonlyField label={t('record.herbariumQuality')}
                                             content={localRecord.herbariumQuality
                                                 ? <i className="bi bi-check text-success"></i>
                                                 : <i className="bi bi-x text-danger"></i>
                                             }/>
                        <RecordReadonlyField label={t('record.originality')}
                                             content={localRecord.originalityStatusName}/>
                        <Row className="align-items-center mb-1">
                            <Col sm={3} className="text-muted small">
                                {t('record.validationStatus')}
                            </Col>
                            <Col sm={9}>
                                <span style={{color: localRecord.validationStatusColor || '#808080'}}
                                      className="ms-2">{localRecord.validationStatusDescription || '-'}</span>
                            </Col>
                        </Row>

                        <h5>Zdroje</h5>
                        {canEdit ? (
                            <RecordInlineField
                                label={t('record.source')}
                                recordId={localRecord.id}
                                field="SOURCE"
                                value={localRecord.source}
                                onUpdated={handleSourceSave}
                                lastEditTimestampNum={localRecord.lastEditTimestampNum || 0}
                            />
                        ) : (
                            localRecord.source?.trim() && (
                                <RecordReadonlyField label={t('record.source')}
                                                     content={localRecord.source}/>
                            )
                        )}
                        <RecordReadonlyField label={t('record.revisedHerbarium')}
                                             content={localRecord.herbariumQuality
                                                 ? <i className="bi bi-check text-success"></i>
                                                 : <i className="bi bi-x text-danger"></i>}/>
                        {localRecord.mapSquares.length > 0 && (
                            <RecordReadonlyField label={t('record.squares')}
                                                 content={localRecord.mapSquares.map((s: {
                                                     code: string
                                                 }) => s.code).join(', ')}/>
                        )}
                        {canEdit ? (
                            <MultiSelectEdit
                                label={t('record.herbariums')}
                                recordId={localRecord.id}
                                currentValue={localRecord.herbariums.map((h): MultiValueOption => ({
                                    id: h.id,
                                    name: h.name,
                                    label: h.label
                                }))}
                                loadOptions={loadHerbariumOptions}
                                addKey="ADDHERBARIUM"
                                deleteKey="DELETEHERBARIUM"
                                onUpdated={(data) => {
                                    setLocalRecord((prev: RecordPladiasFull) => {
                                        const newHerbariums: RecordPladiasFull['herbariums'] = data.updatedValue.map((opt) => ({
                                            id: opt.id,
                                            name: opt.name,
                                            label: opt.label ?? '',
                                        }));
                                        return {
                                            ...prev,
                                            herbariums: newHerbariums,
                                            lastEditTimestampNum: data.newTimestamp
                                        };
                                    });
                                    onFieldUpdated?.(data.newTimestamp);
                                }}
                                lastEditTimestampNum={localRecord.lastEditTimestampNum || 0}
                            />
                        ) : (
                            <div className="d-flex flex-wrap gap-1">
                                {localRecord.herbariums.length === 0 ? (
                                    <span className="text-muted">{t('common.multiValueEdit.none')}</span>
                                ) : (
                                    localRecord.herbariums.map((herb) => (
                                        <span key={herb.id} className="badge bg-secondary">
                                            {herb.name}
                                        </span>
                                    ))
                                )}
                            </div>
                        )}
                        {/* Externí ID: povolené projekty (atlas.externalIdEditableProjectIds) nebo mapAdmin */}
                        {canEdit && canEditOriginalId ? (
                            <RecordInlineField
                                label={t('record.originalId')}
                                recordId={localRecord.id}
                                field="ORIGINALID"
                                value={localRecord.originalId?.toString() ?? ''}
                                onUpdated={handleOriginalIdSave}
                                lastEditTimestampNum={localRecord.lastEditTimestampNum || 0}
                            />
                        ) : (
                            localRecord.originalId?.trim() && (
                                <RecordReadonlyField label={t('record.originalId')}
                                                     content={localRecord.originalId}/>
                            )
                        )}
                        <h5>Technické info</h5>
                        <RecordReadonlyField label={t('record.batch')}
                                             content={localRecord.batch.id.toString()}/>
                        {localRecord.batch.originalFilename?.trim() && (
                            <RecordReadonlyField label={t('record.originalFilename')}
                                                 content={localRecord.batch.originalFilename}/>
                        )}
                        <RecordReadonlyField label="ID" content={localRecord.id.toString()}/>
                        <RecordReadonlyField label={t('record.uploaded')}
                                             content={localRecord.batch.authorName + ' ' + localRecord.batch.createTimestamp}/>
                        {/* Dopočtený fytochorion i aproximace nadmořské výšky se
                            počítají z mapového pole – mají smysl jen v cévnaté
                            instanci, v ne-cevnaté se pole nezobrazuje. */}
                        {isVascular && (
                            <>
                                <RecordReadonlyField label={t('record.phytochorionComputed')}
                                                     content={localRecord.isPhytochorionComputed
                                                         ? <i className="bi bi-check text-success"></i>
                                                         : <i className="bi bi-x text-danger"></i>}/>
                                <RecordReadonlyField label={t('record.altitudeAproximate')}
                                                     content={localRecord.altitudeApproximation
                                                         ? <i className="bi bi-check text-success"></i>
                                                         : <i className="bi bi-x text-danger"></i>}/>
                            </>
                        )}

                        <RecordReadonlyField label={t('record.origin')}
                                             content={localRecord.projectName + ' | ' + localRecord.institutionName}/>
                        <RecordReadonlyField label={t('record.license')} content={localRecord.licenseName}/>
                        {hasRemarks && (
                            <>
                                <h5>{t('record.remarks')}</h5>
                                {localRecord.remarkExcerption?.trim() && (
                                    <RecordReadonlyField label={t('record.remarkExcerption')}
                                                         content={localRecord.remarkExcerption}/>
                                )}
                                {localRecord.remarkOther?.trim() && (
                                    <RecordReadonlyField label={t('record.remarkOther')}
                                                         content={localRecord.remarkOther}/>
                                )}
                                {localRecord.remarkDoubt?.trim() && (
                                    <RecordReadonlyField label={t('record.remarkDoubt')}
                                                         content={localRecord.remarkDoubt}/>
                                )}
                                {localRecord.environment?.trim() && (
                                    <RecordReadonlyField label={t('record.environment')}
                                                         content={localRecord.environment}/>
                                )}
                                {localRecord.detrev?.trim() && (
                                    <RecordReadonlyField label={t('record.detrev')}
                                                         content={localRecord.detrev}/>
                                )}
                            </>
                        )}
                    </Card.Body>
                </Card>
            </Col>
        </Row>
    );
}
