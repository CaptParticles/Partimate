/*
 * Copyright 2020 WICKLETS LLC
 *
 * This file is part of Wick Editor.
 *
 * Wick Editor is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * Wick Editor is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with Wick Editor.  If not, see <https://www.gnu.org/licenses/>.
 */

import React, { Component } from 'react';
import 'bootstrap/dist/css/bootstrap.min.css';
import Modal from 'react-modal';
import ActionButton from 'Editor/Util/ActionButton/ActionButton';

import './_welcomemessage.scss';

// import nightImage from 'resources/interface-images/blue_night.svg';
import nightImageShort from 'resources/splash-screens/partimate_welcome.png';

var classNames = require('classnames');

class WelcomeModal extends Component {
    constructor() {
        super();
        this.forumPost = "https://url.candlestickers.app/updates";
        this.youtubeChannel = "https://www.youtube.com/@battleforavip";
        // Version displayed on this welcome screen only. This is intentionally independent of
        // editorVersion (package/app version) so the welcome copy can be bumped without changing
        // package metadata.
        this.welcomeVersion = "1.1";
        this.updates = [
            "Multi-layer keyframes",
            "Autoline Boil",
            "Major Bug Fixes",
        ]

        /*let t1 = ["Guy de Bree", "Dimp", "Hyun's Dojo"]
        let t2 = ["Constance Ye", "Dan Doggett", "Anonymous"]
        let t3 = ["Gautaum Bose", "Trevor", "Jovanny Rodriguez", "André Bray", "Colin Fitz-Gerald"]
        let t4 = ["Golan Levin", "Daniel Sun", "Benjamin Briand", "Joseph Hocking", "Charisse Hampton", "Jessie Young", "Bluecake", "O.K. Keyes", "Sarksus", "Laurens Bonnema", "Anonymous"]
        let t5 = ["Joe", "Karlin Fox", "StepSwitcher", "Kandy Kat", "Ann Griffin", "Happyships", "Dixie Dorward", "Albin Rodriguex"]
        this.patreonSupporters = t1.concat(t2, t3, t4, t5)*/
    }

    // Render updates as a list.
    renderUpdates = (className) => {
        return (
            <ul className={classNames("updates-list", className)}>
                {this.updates.map((update, i) => {
                    return (<li key={"update-" + i}>{update}</li>);
                })}
            </ul>
        );
    }

    // Render a list of all Patreon supporters.
    /*renderPatreonSupporters = (className) => {
      return  (
        <div className={classNames("supporter-list-container", className)}>
          <a className="welcome-modal-highlight" target="_blank" rel="noopener noreferrer" href="https://www.patreon.com/WickEditor">Become a Patreon Supporter!</a>
          <div className="supporter-list">
            {this.patreonSupporters.join(", ")}
          </div>
        </div>
      );
    }*/

    // Shared footer link. Kept in one place so desktop and mobile stay in sync.
    renderYoutubeLink = () => {
        return (
            <span>
                Check out our <a className="welcome-modal-highlight" target="_blank" rel="noopener noreferrer" href={this.youtubeChannel}>YouTube Channel</a>
            </span>
        );
    }

    renderMobileModal = (modalProps) => {
        return (
            <Modal
                {...modalProps}
                className="modal-body welcome-modal-mobile-body">
                <div className="welcome-modal-mobile-image-container">
                    <div className="partimate-welcome-art partimate-welcome-art--cover">
                        <img className="welcome-modal-mobile-image" alt="Partimate ghost mascot on a red background" src={nightImageShort} />
                    </div>
                </div>
                <div className="welcome-modal-mobile-content">
                    <div className="welcome-modal-title small-modal">Partimate</div>
                    <div className="welcome-modal-subtitle small-modal">Partimate 1.1 has:</div>
                    {this.renderUpdates("small-modal")}
                    {/* {this.renderPatreonSupporters()} */}
                    <div className="welcome-modal-youtube-link small-modal">{this.renderYoutubeLink()}</div>
                </div>
                <div id="welcome-modal-mobile-accept">
                    <ActionButton
                        className="welcome-modal-button"
                        color='green'
                        action={this.props.toggle}
                        text="Try it"
                    />
                </div>
            </Modal>
        );
    }

    renderDesktopModal = (modalProps) => {
        return (
            <Modal
                {...modalProps}
                className="modal-body welcome-modal-body">

                <div id="welcome-modal-interior-content">
                    <div id="welcome-image-container" className="welcome-modal-main-container">
                        <div className="partimate-welcome-art" />
                    </div>
                    <div id="welcome-message-container" className="modal-main-container">
                        <div id="welcome-modal-title" className="welcome-modal-item">Welcome To Partimate!</div>
                        <div id="welcome-modal-subtitle" className="welcome-modal-item">Partimate 1.1 has:</div>
                        <div id="welcome-modal-message" className="welcome-modal-item">
                            {this.renderUpdates()}
                            {/* {this.renderPatreonSupporters("desktop-modal")} */}
                        </div>
                        <div id="welcome-modal-forum-link" className="welcome-modal-item">{this.renderYoutubeLink()}</div>
                        <div id="welcome-modal-footer">
                            <div id="welcome-modal-accept">
                                <ActionButton
                                    className="welcome-modal-button"
                                    color='green'
                                    action={this.props.toggle}
                                    text="Try it"
                                />
                            </div>
                        </div>
                    </div>
                </div>
            </Modal>
        )
    }

    render() {
        let modalProps = {
            isOpen: this.props.open,
            toggle: this.props.toggle,
            onRequestClose: this.props.toggle,
            overlayClassName: "modal-overlay welcome-modal-overlay",
        };

        if (this.props.isMobile) {
            return this.renderMobileModal(modalProps);
        } else {
            return this.renderDesktopModal(modalProps);
        }
    }

}

export default WelcomeModal
