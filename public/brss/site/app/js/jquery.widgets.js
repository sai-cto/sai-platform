
$$.fn.popup = function(settings){

	if (this[0].dialogObj != null) {
		this[0].dialogObj.dialog('destroy');

		if (!this[0].settings.content.is(settings.content)) {
			this[0].settings.content.remove();
		}
	}

	var self = $$.extend(this[0], {

		// settings

		settings : $$.extend({
			'title' : '',
			'content' : '',

			'initCallback' : null,
			'beforeShowCallback' : null,
			'afterShowCallback' : null,
			'hideCallback' : null
		}, settings),

		dialogObj : null,


		// methods

		initPopup : function(){
			self.dialogObj = $$('<div></div>').append(self.settings.content).dialog({
				autoOpen : false,
				modal : true,
				resizable : false,
				closeOnEscape : false,
				dialogClass : 'popup',
				minHeight : 0,

				title : self.settings.title,
				width : ( parseInt($$(settings.content).css('width'))||400 ),

				close : function(event, ui) {
					$$(self.settings.content).find('input, select, textarea, button').blur();

					if ( self.settings.hideCallback && $$.isFunction(self.settings.hideCallback) ) {
						self.settings.hideCallback(self);
					}
				},
				
				open : function(event, ui) {
					if ( self.settings.afterShowCallback && $$.isFunction(self.settings.afterShowCallback) ) {
						self.settings.afterShowCallback(self);
					}
				}
			});

			if ( self.settings.initCallback && $$.isFunction(self.settings.initCallback) ) {
				self.settings.initCallback(self);
			}
		},

		showPopup : function(){
			if (self.dialogObj == null) {
				self.initPopup();
			}


			if ( self.settings.beforeShowCallback && $$.isFunction(self.settings.beforeShowCallback) ) {
				if (self.settings.beforeShowCallback(self)) {
					$$(self.settings.content).show();
					self.dialogObj.dialog('open');
				}
			} else {
				$$(self.settings.content).show();
				self.dialogObj.dialog('open');
			}

			// fix overlay height

			var pageSize = getPageSize();
			if (self.dialogObj.dialog('widget').height() > pageSize[1]) {
				$$('.ui-widget-overlay').css({
					height : parseInt(self.dialogObj.dialog('widget').height())+2+'px'
				})
			} else {
				$$('.ui-widget-overlay').css({
					height : pageSize[1]+'px'
				})
			}

			self.dialogObj.dialog('widget').css({
				'max-width':'100%'/*,
				'max-height':'100%'*/
			});

			// disable window scroll

			$$('body').css({
				'width': $$('body').outerWidth()+'px',
				'overflow': 'hidden'
			});
		},

		hidePopup : function(){
			self.dialogObj.dialog('close');

			$$('body').css({
				'width': 'auto',
				'overflow': 'auto'
			});
		},

		setTitle : function(titleText){
			if (titleText) {
				self.dialogObj.dialog("option", "title", titleText);
			}
		}

	});


	// init

	$$(self.settings.content).hide();

	$$(self).click(function(){
		self.showPopup();
		return false;
	});



	return self;
};



$$.fn.visibleTrigger = function(content, settings){

	if ($$(this).size() > 0) {
		var titleObj = $$(this);

		if ( this[0].visibleTriggerInited === undefined) {
			//
			// init
			//

			var self = $$.extend(this[0], {

				visibleTriggerInited : true,
				content : $$(content),

				inputObj : null,
				blurTimeout : null,

				// settings

				settings : $$.extend({
					'autoHide' : false,
					'defaultStatus' : false,
					'showCallback' : null,
					'hideCallback' : null
				}, settings)
			});

			if ( !titleObj.size() || !self.content.size() ) return false;



			titleObj.unbind('click').click(function(){
				if (self.content.is(':visible')) _hide();
				else _show();

				return false;
			}).css({
				'cursor' : 'pointer'
			});


			// init autohide
			if (self.settings.autoHide) {
				self.inputObj = $$('<input>', {'type':'text'})
					.css({
						'width':'0px',
						'height':'0px',
						'padding':'0px',
						'position':'absolute',
						'left':'-2000px'
					})
					.appendTo(titleObj);

				self.content.find('input,select,textarea')
					.add(self.inputObj)
					.bind('focus', function(){
						clearTimeout(self.blurTimeout);
					})
					.bind('blur', function(){
						self.blurTimeout = setTimeout(function(){
							_hide();
						}, 200);
					});
				self.content.click(function(){
					clearTimeout(self.blurTimeout);
					self.inputObj.focus();
				});
			}


			// default state
			if ( self.settings.defaultStatus ) {
				_show();
			} else {
				_hide();
			}


		} else {
			var self = this[0];
		}


		//
		// methods
		//

		if (typeof(content) == 'string') {
			switch (content) {
				case 'show':
					_show();
					break;

				case 'hide':
					_hide();
					break;

				case 'refresh':
					if ( self.settings.defaultStatus ) {
						_show();
					} else {
						_hide();
					}
					break;
			}
		}
	}



	//
	// functions
	//

	function _show() {
		if (self.settings.autoHide) {
			self.inputObj.focus();
			clearTimeout(self.blurTimeout);
		}

		titleObj.removeClass('status-hide').addClass('status-show').blur();
		self.content.removeClass('status-hide').addClass('status-show').show();

		if ( self.settings.showCallback && $$.isFunction(self.settings.showCallback) ) self.settings.showCallback(titleObj, self.content);
	}
	function _hide() {
		if (self.settings.autoHide) {
			self.inputObj.blur();
			clearTimeout(self.blurTimeout);
		}

		titleObj.removeClass('status-show').addClass('status-hide').blur();
		self.content.removeClass('status-show').addClass('status-hide').hide();

		if ( self.settings.hideCallback && $$.isFunction(self.settings.hideCallback) ) self.settings.hideCallback(titleObj, self.content);
	}

	return $$(this);
};



$$.fn.statusLoader = function(settings){

	var self = $$.extend({

		settings : $$.extend({
			'showTooltip': false,
			'tooltipLabel': ''
		}, settings),

		overlayObj : $$('<div>', {'class':'loader-overlay'}),
		tooltipObj : $$('<div>', {'class':'loader-tooltip'}),
		orderLine  : 0,

		showLoader : function(){
			if (self.overlayObj.is(':visible')) {
				self.orderLine++;
			} else {
//				var pageSize = getPageSize();

				self.overlayObj.css({
//					width : pageSize[0]+'px',
//					height : pageSize[1]+'px'
				}).show();

				if (self.settings.showTooltip) self.tooltipObj.fadeIn(200);
			}
		},

		hideLoader : function(){
			if (self.orderLine > 0) {
				self.orderLine--;
			} else {
				self.overlayObj.hide();
				if (self.settings.showTooltip) self.tooltipObj.hide();
			}
		}

	}, $$(this));

	$$('body').append(self.overlayObj);

	if (self.settings.showTooltip) {
		if (self.settings.tooltipText) self.tooltipObj.html(self.settings.tooltipText);
		$$('body').append(self.tooltipObj);
	}

	return self;
};



$$.fn.customCheckbox = function(){
	$$(this).each(function(i){	
		if($$(this).is('[type=checkbox],[type=radio]')){
			// base settings

			var input = $$(this);
			var inputType = (input.is('[type=checkbox]') ? 'checkbox' : 'radio');
			var inputId = function(){
				var id = input.attr('id');
				if (typeof id !== typeof undefined && id !== false && id !== '') {
					return id;
				} else {
					var newId = input.attr('name')+'-custom'+inputType;
					input.attr('id', newId);
					return newId;
				}
			}();

			// wrap the input in a div 
			var label = $$('<label>',{'class':'custom'+inputType+'-label','for':inputId});
			var container = $$('<span>',{'class':'custom'+inputType}).insertBefore(input).append(input,label);
		}
	});
};



$$.fn.dragScroll = function(settings){

	$$(this).each(function(){
		var self = $$(this);

		var clicked = false,
			clickY,
			clickX;

		//
		// init
		//

		if ( self.data('dragScrollInited') === undefined) {
			self.data('dragScrollInited', true);

			// settings

			var settings = $$.extend({
				'default': {
					'top': 0,
					'left': 0
				},
				'cursor': 'move'
			}, settings);


			// css

			self
				.addClass('drag-scroll')
				.css({
					'overflow': 'auto',
					'-webkit-touch-callout': 'none',
					'-webkit-user-select': 'none',
					'-khtml-user-select': 'none',
					'-moz-user-select': 'none',
					'-ms-user-select': 'none',
					'user-select': 'none'
				});


			// events

			self.on({
				'mousemove': function(e) {
					clicked && update(e);
				},
				'mousedown': function(e) {
					clicked = true;
					clickY = e.pageY;
					clickX = e.pageX;
				},
				'mouseup mouseout': function() {
					clicked = false;
					self.css('cursor', 'auto');
				}
			});
		}


		//
		// functions
		//

		function update(e) {
			self.css('cursor', 'move');

			self.scrollTop(self.scrollTop() + (clickY - e.pageY));
			clickY = e.pageY;
			self.scrollLeft(self.scrollLeft() + (clickX - e.pageX));
			clickX = e.pageX;
		}

		function scrollTo(x, y) {
		}

	});



	return $$(this);
};



$$.fn.sidebarWaypoints = function(settings){
	var self = $$(this),
		pageSize = getPageSize();

	//
	// init
	//

	if (self.size() > 0 && pageSize[0] > 767) {
		$$('.main').waypoint({
			handler: function(direction) {
				if (direction == 'up')
					$$('.sidebar-nav').removeClass('fixed');
				else
					$$('.sidebar-nav').addClass('fixed');
					$$('.sidebar-nav').css({
						'left': self.offset().left + 'px'
					});
			},
			offset: -80
		});
	}

	return self;
}

$$.fn.orderSummaryWaypoints = function(settings){

	var self = $$(this),
		pageSize = getPageSize();

	//
	// init
	//

	if (self.size() > 0 && pageSize[0] > 767) {
		var height = self.outerHeight(),
			width = self.outerWidth(),
			top = 60,
			left = self.offset().left;

		self.css({
			'width': width +'px'
		});

		$$('.waypoint-top').waypoint({
			handler: function(direction) {
				if (direction == 'up')
					self.css({
						'position': 'static'
					});
				else
					fixed();
			},
			offset: top
		});
		$$('.waypoint-bottom').waypoint({
			handler: function(direction) {
				if (direction == 'up')
					fixed();
				else
					absolute();
			},
			offset: top+height
		});
	}


	//
	// functions
	//

	function fixed() {
		self.css({
			'position': 'fixed',
			'top': top +'px',
			'left': left +'px',
			'bottom': 'auto',
			'right': 'auto'
		});
	}

	function absolute() {
		self.css({
			'position': 'absolute',
			'top': 'auto',
			'left': 'auto',
			'bottom': 0,
			'right': 0
		});
	}


	return self;
};



$$.fn.orderAlert = function(settings){
	$$('.alert-overlay').remove();

	var self = $$(this);

	if (self.size() > 0) {
		var overlay = $$('<div>', {'class':'alert-overlay'}),
			close = $$('<div>', {'class':'alert-close'}),
			height = self.outerHeight();

		if (self.hasClass('confirmM3'))
			overlay.css({
				'background-color':'rgba(5,35,0,0.65)'
			});

		$$('<div>', {'class':'wrapper'}).append(self.clone())/*.append(close)*/.appendTo(overlay);
		overlay.appendTo('body').hide();

		var waypoint = self.waypoint({
			handler: function(direction) {
				if (direction == 'up')
					overlay.hide();
				else
					overlay.show();
			},
			offset: -1*height + 50 - 20
		});
		overlay.click(function(){
			waypoint[0].destroy();
			overlay.remove();
		});

	}

	return self;
};



function emulateTypeNumber() {
	$$('.id-number-emulator').each(function(){
		if (this.type != 'number') this.type = 'number';
	});
}

$$.fn.wizard = function() {
	var self = $$(this);

	if (self.size() > 0) {
		// emulate type number
		emulateTypeNumber();

		// waipoints
		self.find('.order-summary').orderSummaryWaypoints();

		// alerts
		var activeStep = self.find('.order-section.expanded');
		if (activeStep.size() > 0) {
			// scroll
			$$('.alert-overlay').remove();
			$$.scrollTo(activeStep, 800, {
				offset: {
					top: -80
				},
				onAfter: function() {
					self.find('.message.errorM3, .message.confirmM3').orderAlert();
				}
			});
		} else {
			self.find('.message.errorM3, .message.confirmM3').orderAlert();
		}

		// before unload
		window.onbeforeunload = function(e) {
			var msg = 'Are you sure you want to leave this page?';
			if(typeof e == "undefined")
				e = window.event;
			if(e) {
				e.returnValue = msg;
				if (e.stopPropagation) {
					e.stopPropagation();
					e.preventDefault();
				}
			}
			return msg;
		}
	}
}



