import '../styles/account-v2.css';
import { useDialog } from '../hooks/useDialog';

import React, { useState, useEffect, useRef } from 'react';
import type { Author } from '../types';
import { XMarkIcon, UserCircleIcon } from './icons/Icons';
import * as api from '../api/client';
import { ResilientImage } from './ResilientImage';

interface ConnectionsModalProps {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    userId: string;
    type: 'followers' | 'following';
    viewerId?: string;
    onSignIn?: () => void;
    onFollowingChange?: (targetId: string, isFollowing: boolean) => void;
}

export const ConnectionsModal: React.FC<ConnectionsModalProps> = ({ isOpen, onClose, title, userId, type, viewerId, onFollowingChange, onSignIn = () => { window.location.hash = '/auth'; } }) => {
    const [users, setUsers] = useState<Author[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [listError, setListError] = useState('');
    const [followErrors, setFollowErrors] = useState(new Map<string, string>());
    const listGeneration = useRef(0);
    const [retry, setRetry] = useState(0);
    const [pendingUsers, setPendingUsers] = useState<Set<string>>(new Set());

    useEffect(() => {
        if (isOpen) {
            let active = true;
            listGeneration.current++;
            setIsLoading(true);
            setListError('');
            setFollowErrors(new Map());
            setPendingUsers(new Set());
            const fetchFn = type === 'followers' ? api.getUserFollowers : api.getUserFollowing;
            fetchFn(userId).then(data => {
                if (active) setUsers(data);
            }).catch(failure => {
                if (active) setListError(failure instanceof Error ? failure.message : 'These connections could not be loaded.');
            }).finally(() => {
                if (active) setIsLoading(false);
            });
            return () => { active = false; listGeneration.current++; };
        }
    }, [isOpen, userId, type, viewerId, retry]);

    const dialogRef = useDialog(isOpen, onClose);

    const handleFollowToggle = async (user: Author) => {
        if (!viewerId) { onClose(); onSignIn(); return; }
        if (user.id === viewerId || pendingUsers.has(user.id)) return;
        const nextFollowing = !user.isFollowing;
        const generation = listGeneration.current;
        setFollowErrors(previous => {
            if (!previous.has(user.id)) return previous;
            const next = new Map(previous);
            next.delete(user.id);
            return next;
        });
        setPendingUsers(previous => new Set(previous).add(user.id));
        try {
            const confirmed = user.isFollowing ? await api.unfollowUser(user.id) : await api.followUser(user.id);
            if (listGeneration.current !== generation) return;
            const isFollowing = confirmed?.id === user.id && typeof confirmed.isFollowing === 'boolean' ? confirmed.isFollowing : nextFollowing;
            setUsers(prev => type === 'following' && userId === viewerId && !isFollowing
                ? prev.filter(item => item.id !== user.id)
                : prev.map(item => item.id === user.id ? { ...item, isFollowing } : item));
            onFollowingChange?.(user.id, isFollowing);
        } catch (failure) {
            if (listGeneration.current !== generation) return;
            setFollowErrors(previous => new Map(previous).set(user.id, failure instanceof Error ? failure.message : 'This follow could not be updated.'));
        } finally {
            if (listGeneration.current === generation) setPendingUsers(previous => {
                const next = new Set(previous);
                next.delete(user.id);
                return next;
            });
        }
    };

    if (!isOpen) return null;

    return (
        <div className="account-v2-dialog fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200" onClick={onClose}>
            <div ref={dialogRef} tabIndex={-1} className="bg-white dark:bg-dark-surface w-full max-w-md rounded-2xl shadow-2xl flex flex-col max-h-[80vh] overflow-hidden animate-in zoom-in-95 duration-200" role="dialog" aria-modal="true" aria-labelledby="connections-modal-title" onClick={event => event.stopPropagation()}>
                <div className="p-4 border-b border-gray-100 dark:border-dark-border flex justify-between items-center">
                    <h3 id="connections-modal-title" className="font-sans font-bold text-lg text-text-rich dark:text-dark-text-rich">{title}</h3>
                    <button type="button" onClick={onClose} aria-label="Close connections" className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-dark-surface-alt transition-colors">
                        <XMarkIcon className="w-5 h-5 text-gray-500" />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto p-2">
                    {isLoading ? (
                        <div className="p-8 text-center text-gray-500" role="status">Loading connections…</div>
                    ) : listError ? (
                        <div className="p-8 text-center" role="alert"><p className="text-sm text-danger">{listError}</p><button type="button" className="mt-4 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white" onClick={() => setRetry(value => value + 1)}>Try again</button></div>
                    ) : users.length === 0 ? (
                        <div className="p-8 text-center text-gray-500" role="status">{type === 'followers' ? 'No followers yet. Your people will find you.' : 'No writers followed yet. Explore a profile to get started.'}</div>
                    ) : (
                        <div className="space-y-1">
                            {users.map(user => (
                                <div key={user.id}>
                                    <div className="ww-connection-row ww-arrive-quiet flex items-center justify-between p-3 hover:bg-gray-50 dark:hover:bg-dark-surface-alt rounded-xl transition-colors group">
                                        <button type="button" className="ww-connection-profile" onClick={() => { onClose(); window.location.hash = `/author/${user.id}`; }}>
                                            <ResilientImage src={user.avatarUrl} alt={user.name} fallbackLabel={user.name} className="w-10 h-10 rounded-full object-cover" />
                                            <div>
                                                <h4 className="font-sans font-bold text-sm text-text-rich dark:text-dark-text-rich">{user.name}</h4>
                                                {user.bio && <p className="text-xs text-gray-500 truncate max-w-[150px]">{user.bio}</p>}
                                            </div>
                                        </button>
                                        {user.id !== viewerId && <button
                                            type="button"
                                            onClick={() => handleFollowToggle(user)}
                                            disabled={pendingUsers.has(user.id)}
                                            aria-busy={pendingUsers.has(user.id)}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                                user.isFollowing
                                                ? 'bg-gray-100 dark:bg-dark-border text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-dark-surface'
                                                : 'bg-accent text-white hover:bg-primary'
                                            }`}
                                        >
                                            {pendingUsers.has(user.id) ? 'Updating…' : user.isFollowing ? 'Following' : 'Follow'}
                                        </button>}
                                    </div>
                                    {followErrors.has(user.id) && <p role="alert" className="px-3 pb-2 text-xs text-danger">{followErrors.get(user.id)}</p>}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
